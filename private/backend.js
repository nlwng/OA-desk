// 私有后端：个人办公工作台（OA-desk）数据同步
// 职责：把前端离线缓存（localStorage）与资料库数据表做双向同步。
// pull_data 全量拉取四张表；push_changes 批量应用前端变更（新增/更新/删除）。

const DB_TODOS = "ADLGvafzALA7JYQuNe9a9M";    // 待办任务
const DB_NOTES = "0Mmm3dK0RVYCU8BvnWKdTg";    // 灵感速记
const DB_PROJECTS = "6PfdpVyMUYXuTE1JiWu2Wh"; // 项目跟进
const DB_MEMOS = "4ixaqCO56CM4psXx8ivgcw";    // 备忘录

const PRIO_MAP = { high: "高", mid: "中", low: "低" };
const MAX_PAGES = 15;   // 每表最多 15 页（200 行/页），超出置 truncated
const MAX_OPS = 55;     // 单次调用最多 55 个写操作（平台 64 次调用预算内）

function s(v) {
  return (v == null ? "" : String(v)).trim();
}
function num(v) {
  var n = Number(v);
  return isFinite(n) ? n : 0;
}
function clip(v, n) {
  var t = (v == null ? "" : String(v));
  return t.length > n ? t.slice(0, n) : t;
}

async function readAll(databaseId, ctx) {
  var rows = [];
  var cursor = undefined;
  var pages = 0;
  var truncated = false;
  while (true) {
    var page = await ctx.db.query({ databaseId: databaseId, pageSize: 200, startCursor: cursor });
    rows = rows.concat(page.results || []);
    if (page.hasMore && page.nextCursor && pages < MAX_PAGES - 1) {
      cursor = page.nextCursor;
      pages++;
    } else {
      if (page.hasMore && page.nextCursor) truncated = true;
      cursor = undefined;
    }
    if (!cursor) break;
  }
  return { rows: rows, truncated: truncated };
}

function rowToTodo(r) {
  return {
    rid: r.record_id,
    localId: s(r["本地ID"]),
    title: s(r["任务内容"]),
    priority: s(r["优先级"]) || "中",
    due: typeof r["截止日期"] === "string" ? r["截止日期"].slice(0, 10) : "",
    done: !!r["完成"],
    doneAt: num(r["完成时间"]),
    projectId: s(r["所属项目"]),
    postponed: num(r["顺延次数"]),
    createdAt: num(r["创建时间"]),
    updatedAt: num(r["更新时间"]),
    sample: !!r["示例"]
  };
}
function rowToNote(r) {
  return {
    rid: r.record_id,
    localId: s(r["本地ID"]),
    content: s(r["内容"]),
    tags: s(r["标签"]),
    createdAt: num(r["创建时间"]),
    updatedAt: num(r["更新时间"]),
    sample: !!r["示例"]
  };
}
function rowToProject(r) {
  return {
    rid: r.record_id,
    localId: s(r["本地ID"]),
    name: s(r["项目名称"]) || "未命名项目",
    stage: s(r["当前阶段"]),
    next: s(r["下一步"]),
    blocker: s(r["卡点"]),
    createdAt: num(r["创建时间"]),
    updatedAt: num(r["更新时间"]),
    sample: !!r["示例"]
  };
}
function rowToMemo(r) {
  return {
    rid: r.record_id,
    localId: s(r["本地ID"]),
    title: s(r["标题"]),
    content: s(r["内容"]),
    pinned: !!r["置顶"],
    projectId: s(r["所属项目"]),
    createdAt: num(r["创建时间"]),
    updatedAt: num(r["更新时间"]),
    sample: !!r["示例"]
  };
}

function todoProps(u) {
  var p = {
    "任务内容": { text: clip(u.title, 500) || " " },
    "优先级": { select: PRIO_MAP[u.priority] || "中" },
    "完成": { checkbox: !!u.done },
    "所属项目": { text: clip(u.projectId, 100) || " " },
    "顺延次数": { number: num(u.postponed) },
    "本地ID": { text: clip(u.localId, 100) || " " },
    "创建时间": { number: num(u.createdAt) },
    "更新时间": { number: num(u.updatedAt) },
    "示例": { checkbox: !!u.sample }
  };
  if (u.due) p["截止日期"] = { date: clip(u.due, 10) };
  if (u.doneAt) p["完成时间"] = { number: num(u.doneAt) };
  return p;
}
function noteProps(u) {
  return {
    "内容": { text: clip(u.content, 2000) || " " },
    "标签": { text: clip(u.tags, 300) || " " },
    "本地ID": { text: clip(u.localId, 100) || " " },
    "创建时间": { number: num(u.createdAt) },
    "更新时间": { number: num(u.updatedAt) },
    "示例": { checkbox: !!u.sample }
  };
}
function projectProps(u) {
  return {
    "项目名称": { text: clip(u.name, 200) || " " },
    "当前阶段": { text: clip(u.stage, 200) || " " },
    "下一步": { text: clip(u.next, 500) || " " },
    "卡点": { text: clip(u.blocker, 500) || " " },
    "本地ID": { text: clip(u.localId, 100) || " " },
    "创建时间": { number: num(u.createdAt) },
    "更新时间": { number: num(u.updatedAt) },
    "示例": { checkbox: !!u.sample }
  };
}
function memoProps(u) {
  return {
    "标题": { text: clip(u.title, 200) || " " },
    "内容": { text: clip(u.content, 2000) || " " },
    "置顶": { checkbox: !!u.pinned },
    "所属项目": { text: clip(u.projectId, 100) || " " },
    "本地ID": { text: clip(u.localId, 100) || " " },
    "创建时间": { number: num(u.createdAt) },
    "更新时间": { number: num(u.updatedAt) },
    "示例": { checkbox: !!u.sample }
  };
}

export async function pull_data(input, ctx) {
  const res = await Promise.all([
    readAll(DB_TODOS, ctx),
    readAll(DB_NOTES, ctx),
    readAll(DB_PROJECTS, ctx),
    readAll(DB_MEMOS, ctx)
  ]);
  return {
    todos: res[0].rows.map(rowToTodo),
    notes: res[1].rows.map(rowToNote),
    projects: res[2].rows.map(rowToProject),
    memos: res[3].rows.map(rowToMemo),
    truncated: res[0].truncated || res[1].truncated || res[2].truncated || res[3].truncated,
    serverTime: Date.now()
  };
}

export async function push_changes(input, ctx) {
  input = input || {};
  const saved = [];
  const errors = [];
  let opsLeft = MAX_OPS;
  let skipped = 0;

  function take(list) {
    const arr = Array.isArray(list) ? list : [];
    const n = Math.min(arr.length, opsLeft);
    opsLeft -= n;
    skipped += arr.length - n;
    return arr.slice(0, n);
  }
  function errProps(e) {
    return String((e && e.message) || e).slice(0, 200);
  }

  const T = input.todos || {};
  const N = input.notes || {};
  const P = input.projects || {};

  for (const u of take(T.upserts)) {
    if (!u || !u.localId) { errors.push({ table: "todos", localId: "", error: "missing localId" }); continue; }
    try {
      const props = todoProps(u);
      if (u.rid) {
        await ctx.db.updateRecord({ databaseId: DB_TODOS, recordId: u.rid, properties: props });
        saved.push({ table: "todos", localId: u.localId, rid: u.rid });
      } else {
        const r = await ctx.db.addRecord({ databaseId: DB_TODOS, properties: props });
        saved.push({ table: "todos", localId: u.localId, rid: r.id });
      }
    } catch (e) {
      errors.push({ table: "todos", localId: u.localId, error: errProps(e) });
    }
  }
  for (const rid of take(T.deletes)) {
    try { await ctx.db.deleteRecord({ databaseId: DB_TODOS, recordId: rid }); }
    catch (e) { errors.push({ table: "todos", localId: rid, error: errProps(e) }); }
  }

  for (const u of take(N.upserts)) {
    if (!u || !u.localId) { errors.push({ table: "notes", localId: "", error: "missing localId" }); continue; }
    try {
      const props = noteProps(u);
      if (u.rid) {
        await ctx.db.updateRecord({ databaseId: DB_NOTES, recordId: u.rid, properties: props });
        saved.push({ table: "notes", localId: u.localId, rid: u.rid });
      } else {
        const r = await ctx.db.addRecord({ databaseId: DB_NOTES, properties: props });
        saved.push({ table: "notes", localId: u.localId, rid: r.id });
      }
    } catch (e) {
      errors.push({ table: "notes", localId: u.localId, error: errProps(e) });
    }
  }
  for (const rid of take(N.deletes)) {
    try { await ctx.db.deleteRecord({ databaseId: DB_NOTES, recordId: rid }); }
    catch (e) { errors.push({ table: "notes", localId: rid, error: errProps(e) }); }
  }

  for (const u of take(P.upserts)) {
    if (!u || !u.localId) { errors.push({ table: "projects", localId: "", error: "missing localId" }); continue; }
    try {
      const props = projectProps(u);
      if (u.rid) {
        await ctx.db.updateRecord({ databaseId: DB_PROJECTS, recordId: u.rid, properties: props });
        saved.push({ table: "projects", localId: u.localId, rid: u.rid });
      } else {
        const r = await ctx.db.addRecord({ databaseId: DB_PROJECTS, properties: props });
        saved.push({ table: "projects", localId: u.localId, rid: r.id });
      }
    } catch (e) {
      errors.push({ table: "projects", localId: u.localId, error: errProps(e) });
    }
  }
  for (const rid of take(P.deletes)) {
    try { await ctx.db.deleteRecord({ databaseId: DB_PROJECTS, recordId: rid }); }
    catch (e) { errors.push({ table: "projects", localId: rid, error: errProps(e) }); }
  }

  const M = input.memos || {};
  for (const u of take(M.upserts)) {
    if (!u || !u.localId) { errors.push({ table: "memos", localId: "", error: "missing localId" }); continue; }
    try {
      const props = memoProps(u);
      if (u.rid) {
        await ctx.db.updateRecord({ databaseId: DB_MEMOS, recordId: u.rid, properties: props });
        saved.push({ table: "memos", localId: u.localId, rid: u.rid });
      } else {
        const r = await ctx.db.addRecord({ databaseId: DB_MEMOS, properties: props });
        saved.push({ table: "memos", localId: u.localId, rid: r.id });
      }
    } catch (e) {
      errors.push({ table: "memos", localId: u.localId, error: errProps(e) });
    }
  }
  for (const rid of take(M.deletes)) {
    try { await ctx.db.deleteRecord({ databaseId: DB_MEMOS, recordId: rid }); }
    catch (e) { errors.push({ table: "memos", localId: rid, error: errProps(e) }); }
  }

  return { saved: saved, errors: errors, skipped: skipped, serverTime: Date.now() };
}
