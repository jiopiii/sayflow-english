import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFile(path.join(root, file), "utf8");
const [app, pack, html, readme] = await Promise.all([
  read("app.js"),
  read("pack.js"),
  read("index.html"),
  read("README.md")
]);

function templateBody(source, name) {
  const startToken = `const ${name} = \``;
  const start = source.indexOf(startToken);
  const end = source.indexOf("`.trim();", start + startToken.length);
  assert(start >= 0 && end > start, `未找到 ${name}`);
  return source.slice(start + startToken.length, end);
}

function functionBody(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert(start >= 0, `未找到函数 ${name}`);
  const nextFunction = source.indexOf("\n  function ", start + marker.length);
  const nextAsyncFunction = source.indexOf("\n  async function ", start + marker.length);
  const candidates = [nextFunction, nextAsyncFunction].filter((index) => index > start);
  const end = candidates.length ? Math.min(...candidates) : source.length;
  return source.slice(start, end);
}

const translationRules = templateBody(app, "TRANSLATION_RULES");
const learningRules = templateBody(app, "LEARNING_CARD_RULES");
const resultSchema = templateBody(app, "RESULT_SCHEMA");
const systemPrompt = templateBody(app, "SYSTEM_PROMPT");
const freePrompt = templateBody(app, "FREE_INPUT_PROMPT");
const taskGenerator = templateBody(app, "TASK_GENERATOR_PROMPT");
const lookupPrompt = templateBody(app, "LOOKUP_SYSTEM_PROMPT");

const expand = (prompt) => prompt
  .replaceAll("${TRANSLATION_RULES}", translationRules)
  .replaceAll("${LEARNING_CARD_RULES}", learningRules)
  .replaceAll("${RESULT_SCHEMA}", resultSchema);

const expandedSystem = expand(systemPrompt);
const expandedFree = expand(freePrompt);
const translationPromptText = [
  translationRules,
  learningRules,
  expandedSystem,
  expandedFree
].join("\n");

assert.match(translationRules, /先理解完整原意，再写 natural_versions，最后从已经完成的译文里提取语块和词/);
assert.match(translationRules, /任何学习字段都不能反过来改变或推高译文的难度/);
assert.match(translationRules, /普通输入通常写 1-3 句，较长输入写 3-6 句/);
assert.match(translationRules, /相邻句子最多两句用 I/);
assert.match(learningRules, /key_words 给 0-6 个/);
assert.match(learningRules, /没有数量下限，也没有 B1-C2 等级门槛/);
assert.match(learningRules, /当前义项必须只标记一次 in_context: true/);
assert.match(learningRules, /word_family 只留真实派生词/);
assert.match(learningRules, /不重复的拆词、词根或语义联想/);
assert.match(resultSchema, /natural \| work \| concise \| polite/);
assert.doesNotMatch(resultSchema, /practice_prompts/);
assert.doesNotMatch(translationPromptText, /4-6 个|优先 B2\/C1|B1 \| B2 \| C1 \| C2/);
assert.ok(expandedSystem.length < 4300, `任务提示词过长：${expandedSystem.length}`);
assert.ok(expandedFree.length < 3900, `自由输入提示词过长：${expandedFree.length}`);
assert.match(systemPrompt, /\$\{TRANSLATION_RULES\}/);
assert.match(systemPrompt, /\$\{LEARNING_CARD_RULES\}/);
assert.match(freePrompt, /\$\{TRANSLATION_RULES\}/);
assert.match(freePrompt, /\$\{LEARNING_CARD_RULES\}/);
assert.match(freePrompt, /不输出 practice_prompts/);
assert.match(systemPrompt, /额外加入 "practice_prompts"/);

assert.match(taskGenerator, /全场景模式：3 个任务分别来自 3 个不同场景/);
assert.match(taskGenerator, /"scene":"场景 ID"/);
assert.match(lookupPrompt, /不把地区俚语当作默认答案/);

const tasksStart = app.indexOf("const TASKS = [");
const tasksEnd = app.indexOf("\n  ];", tasksStart);
assert.ok(tasksStart >= 0 && tasksEnd > tasksStart, "未找到任务池");
const tasks = Function(`return (${app.slice(tasksStart + "const TASKS = ".length, tasksEnd + 4)})`)();
assert.equal(tasks.length, 104, "基础任务数应为 104");
assert.equal(new Set(tasks.map((task) => task.id)).size, 104, "任务 ID 必须唯一");

const scenesStart = app.indexOf("const SCENE_ORDER = [");
const scenesEnd = app.indexOf("];", scenesStart);
const scenes = Function(`return (${app.slice(scenesStart + "const SCENE_ORDER = ".length, scenesEnd + 1)})`)();
assert.equal(scenes.length, 13, "场景数应为 13");
assert.equal(
  new Set(tasks.map((task) => task.scene)).size,
  13,
  "每个场景都必须有基础任务"
);
assert.ok(tasks.every((task) => scenes.includes(task.scene)), "任务包含未知场景");

const shuffleBody = functionBody(app, "shuffleVisibleTasks");
const allScenesBody = functionBody(app, "randomizeAllScenes");
const generateBody = functionBody(app, "generateTaskSet");
const normalizeBody = functionBody(app, "normalizeGeneratedTasks");
const requestAiBody = functionBody(app, "requestAiResult");
const allScenesAiRequests = allScenesBody.match(/requestChatCompletion\(/g) || [];
assert.match(shuffleBody, /await generateTaskSet\(activeScene\)/);
assert.match(shuffleBody, /await randomizeAllScenes\(\)/);
assert.match(allScenesBody, /requestChatCompletion\(/);
assert.match(allScenesBody, /normalizeGeneratedTasks\([\s\S]*allowedScenes/);
assert.match(allScenesBody, /mergeFreshTaskSet\(/);
assert.match(allScenesBody, /avoidedFingerprints/);
assert.equal(allScenesAiRequests.length, 1, "全场景随机只能发起一次 AI 请求");
assert.match(generateBody, /requestChatCompletion\(/);
assert.match(normalizeBody, /allowedScenes/);
assert.match(requestAiBody, /const handleDelta = \(rawContent\) =>/);
assert.match(requestAiBody, /stream: true/);
assert.match(requestAiBody, /if \(!previewShown\) \{[\s\S]*scrollToResult/);
assert.doesNotMatch(requestAiBody, /stream: Boolean\(activeTask\)/);
assert.match(html, /id="randomAllTasksButton"[^>]+title="用 AI/);
assert.match(html, /id="shuffleTasksButton"[^>]+title="用 AI/);
assert.doesNotMatch(readme, /“换一组任务”和“全场景随机”都使用本地任务组合/);
assert.match(app, /function isUsefulLearningItem\(/);
assert.doesNotMatch(app, /isAdvancedLearningItem/, "旧重点词筛选函数名仍有残留");
assert.doesNotMatch(
  functionBody(app, "isUsefulLearningItem"),
  /a1\|a2\|b1\|b2\|c1\|c2/i,
  "重点词筛选不应再依赖 CEFR 等级"
);

const taskSkills = Function(
  `return (${app.slice(
    app.indexOf("const TASK_SKILLS = ") + "const TASK_SKILLS = ".length,
    app.indexOf(";", app.indexOf("const TASK_SKILLS = "))
  )})`
)();
const normalizeTaskSkillSource = functionBody(app, "normalizeTaskSkill");
const normalizeGeneratedTasksSource = normalizeBody;
const normalizerFactory = new Function(
  "SCENE_LABELS",
  "TASK_TWISTS",
  "DEFAULT_REPAIR",
  "TASK_SKILLS",
  "cleanText",
  "asArray",
  `${normalizeGeneratedTasksSource}
   ${normalizeTaskSkillSource}
   return { normalizeGeneratedTasks };`
);
const { normalizeGeneratedTasks } = normalizerFactory(
  Function(`return (${app.slice(
    app.indexOf("const SCENE_LABELS = {") + "const SCENE_LABELS = ".length,
    app.indexOf("};", app.indexOf("const SCENE_LABELS = {")) + 1
  )})`)(),
  Function(`return (${app.slice(
    app.indexOf("const TASK_TWISTS = [") + "const TASK_TWISTS = ".length,
    app.indexOf("];", app.indexOf("const TASK_TWISTS = [")) + 1
  )})`)(),
  app.match(/const DEFAULT_REPAIR = "([^"]+)"/)[1],
  taskSkills,
  (value) => String(value ?? "").trim(),
  (value) => Array.isArray(value) ? value : value ? [value] : []
);
const validTask = (index, scene = "") => ({
  scene,
  title: `任务 ${index}`,
  prompt: `场景 ${index}`,
  skill: taskSkills[index],
  twist: ["快节奏", "临时变化", "确认细节"][index],
  counterpart: "Hello.",
  counterpartZh: "你好。",
  replyBrief: "说明情况。",
  followUp: "Really?",
  followUpZh: "真的吗？",
  repair: "Could you say that again?"
});
const singleSceneTasks = normalizeGeneratedTasks(
  { tasks: [validTask(0), validTask(1), validTask(2)] },
  "life"
);
assert.equal(singleSceneTasks.length, 3, "单场景任务标准化失败");
assert.ok(singleSceneTasks.every((task) => task.scene === "life"));
const mixedSceneTasks = normalizeGeneratedTasks(
  {
    tasks: [
      validTask(0, "hospitality"),
      validTask(1, "life"),
      validTask(2, "work")
    ]
  },
  { allowedScenes: ["hospitality", "life", "work", "social"] }
);
assert.equal(new Set(mixedSceneTasks.map((task) => task.scene)).size, 3, "全场景任务未保持不同场景");
const invalidMixedTasks = normalizeGeneratedTasks(
  {
    tasks: [
      validTask(0, "unknown"),
      validTask(1, "life"),
      validTask(2, "life")
    ]
  },
  { allowedScenes: ["hospitality", "life", "work"] }
);
assert.equal(invalidMixedTasks.length, 1, "无效或重复场景的任务应被丢弃");
assert.equal(invalidMixedTasks[0].scene, "life");

const fingerprintFactory = new Function(
  "asArray",
  [
    "normalizeTaskFingerprintText",
    "taskContentFingerprint",
    "collectTaskFingerprints",
    "readTaskFingerprint",
    "taskTextBigrams",
    "areTaskFingerprintsDuplicate",
    "isDuplicateTask",
    "mergeFreshTaskSet"
  ].map((name) => functionBody(app, name)).join("\n") +
  "\nreturn { taskContentFingerprint, collectTaskFingerprints, isDuplicateTask, mergeFreshTaskSet };"
)(function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value === null || typeof value === "undefined" || value === "") return [];
  return [value];
});
const currentTask = {
  scene: "office",
  title: "和同事换班",
  prompt: "同事临时请我代班，我需要确认时间。"
};
const repeatedTask = {
  scene: "office",
  title: "和同事换班！",
  prompt: "同事临时请我代班，我需要确认时间"
};
const freshAiTask = {
  scene: "shopping",
  title: "退货运费",
  prompt: "店员说退货运费需要我自己承担。"
};
const freshLocalTask = {
  scene: "travel",
  title: "行李晚到",
  prompt: "机场说行李明天才能送到酒店。"
};
const freshLocalTaskTwo = {
  scene: "life",
  title: "热水器维修",
  prompt: "房东说维修人员明天下午会上门。"
};
const currentFingerprints = fingerprintFactory.collectTaskFingerprints([currentTask]);
assert.equal(
  fingerprintFactory.isDuplicateTask(repeatedTask, currentFingerprints),
  true,
  "标点或空格不同但内容相同的任务仍应判重"
);
assert.equal(
  fingerprintFactory.isDuplicateTask(freshAiTask, currentFingerprints),
  false,
  "不同场景的新任务不应被误判为重复"
);
const mixedFreshSet = fingerprintFactory.mergeFreshTaskSet(
  [repeatedTask, freshAiTask],
  [freshLocalTask, currentTask, freshLocalTaskTwo],
  currentFingerprints,
  3
);
assert.deepEqual(
  mixedFreshSet.map((task) => task.title),
  [freshAiTask.title, freshLocalTask.title, freshLocalTaskTwo.title],
  "重复的 AI 任务应被丢弃并由本地新任务补齐"
);
assert.equal(
  fingerprintFactory.mergeFreshTaskSet(
    [repeatedTask],
    [currentTask],
    currentFingerprints,
    1
  ).length,
  0,
  "当前和近期指纹必须阻止重复任务进入结果"
);

const stories = app.match(/const stories = `([^`]+)`/)[1].split("\n").map(row => row.split("|"));
assert.equal(stories.length, 100);
assert.equal(new Set(stories.map(row => row[3])).size, 100);
for (const row of stories) {
  assert.equal(row.length, 5);
  assert(row.every(part => part.trim()));
  assert.match(row[3], /[a-z]/i);
  assert.match(row[4], /[一-龥]/);
}
for (const id of ["autoScenes","moreScenes","zhMode","topicBar"]) {
  assert(html.includes('id="' + id + '"'));
}
const appVersion = app.match(/contentVersion: "([^"]+)"/)?.[1];
const packVersion = pack.match(/contentVersion: "([^"]+)"/)?.[1];
assert.equal(appVersion, packVersion, "app.js 与 pack.js 内容版本必须一致");
assert.match(readme, new RegExp(`内容版本 \`${appVersion.replaceAll(".", "\\.")}\``));

console.log(JSON.stringify({
  version: appVersion,
  tasks: tasks.length,
  scenes: scenes.length,
  prompts: {
    systemChars: expandedSystem.length,
    freeInputChars: expandedFree.length,
    taskGeneratorChars: taskGenerator.length,
    lookupChars: lookupPrompt.length
  },
  taskButtons: "AI generation with local fallback"
}, null, 2));
