#!/usr/bin/env node
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const code = fs.readFileSync(path.join(ROOT, "csgmooc-helper.user-V2.0.js"), "utf8");

function runtimeBins() {
  const out = [];
  if (process.env.YZJ_RUNTIME) out.push(process.env.YZJ_RUNTIME);
  const base = path.join(process.env.LOCALAPPDATA || "", "OpenAI", "Codex", "runtimes", "cua_node");
  try {
    for (const name of fs.readdirSync(base)) {
      const bin = path.join(base, name, "bin");
      if (fs.existsSync(path.join(bin, "node.exe")) && fs.existsSync(path.join(bin, "node_modules"))) out.push(bin);
    }
  } catch { /* runtime directory is optional */ }
  out.sort((a, b) => {
    try { return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs; } catch { return 0; }
  });
  return out;
}

function loadPlaywright() {
  for (const dir of [process.env.PLAYWRIGHT_MODULE_DIR, ...runtimeBins()].filter(Boolean)) {
    try { return createRequire("file:///" + dir.replace(/\\/g, "/") + "/")("playwright"); } catch { /* next */ }
  }
  return createRequire(import.meta.url)("playwright");
}

const SHIM = `
(function () {
  const P = "yzj_";
  const stats = { aiCalls: 0, saveCalls: 0, paperMode: "mixed", answerMode: "malformed", saves: [] };
  window.__v2stub = stats;
  window.GM_getValue = (k, d) => {
    const v = localStorage.getItem(P + k);
    return v === null ? d : JSON.parse(v);
  };
  window.GM_setValue = (k, v) => localStorage.setItem(P + k, JSON.stringify(v));
  window.GM_setClipboard = (t) => localStorage.setItem(P + "__clip", String(t));
  window.GM_xmlhttpRequest = (o) => {
    if (String(o.method || "GET").toUpperCase() === "GET" && String(o.url || "").endsWith("/models")) {
      setTimeout(() => o.onload && o.onload({ status: 200, responseText: JSON.stringify({ data: [{ id: "test-model" }] }) }), 5);
      return { abort() {} };
    }
    const body = JSON.parse(o.data || "{}");
    const prompt = (body.messages || []).map((m) => Array.isArray(m.content)
      ? m.content.filter((x) => x && x.type === "text").map((x) => x.text).join("\\n")
      : String(m.content)).join("\\n");
    const range = prompt.match(/(\\d+)\\s*(?:到|–|-|~)\\s*(\\d+)/);
    const from = range ? Number(range[1]) : 1;
    const to = range ? Number(range[2]) : 1;
    const malformed = ["A", "only-one-segment", "上极限偏差#CSG#下极限偏差"];
    const answers = [];
    for (let i = from; i <= to; i += 1) {
      answers.push({
        no: i,
        answer: stats.answerMode === "malformed" ? malformed[i - 1] : "A",
      });
    }
    stats.aiCalls += 1;
    const payload = {
      choices: [{ message: { content: JSON.stringify({ answers }) }, finish_reason: "stop" }],
      usage: { total_tokens: 20 },
    };
    setTimeout(() => o.onload && o.onload({ status: 200, responseText: JSON.stringify(payload) }), 5);
    return { abort() {} };
  };

  const response = (data) => new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
  window.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("getStuTestQuizAnswer")) {
      const ids = stats.paperMode === "direct" ? [500] : [1, 2, 3];
      return response({ code: 200, data: ids.map((questionId) => ({ questionId })) });
    }
    if (u.includes("getModuleStatusAndLastTime")) {
      return response({ errcode: 200, data: [{ submitId: "777", tcid: "176579", ttid: "11341" }] });
    }
    if (u.includes("getquestionsum")) {
      if (stats.paperMode === "direct") {
        return response({ errcode: 200, data: { questionList: [{ questions: [
          { sqid: 500, q_type: 0, q_desc: "<p>ordinary question</p>",
            optionJsons: [{ number: "A", option: "A" }, { number: "B", option: "B" }] },
        ] }] } });
      }
      return response({ errcode: 200, data: { questionList: [{ questions: [
        { sqid: 1, q_type: 0, q_desc: "<p>ordinary single choice question</p>",
          optionJsons: ["A", "B"].map((x) => ({ number: x, option: x })) },
        { sqid: 2, q_type: 3, q_desc: "<p>正常两空 ____ 和 ____。</p>",
          optionJsons: [{ number: "1", option: null }, { number: "2", option: null }] },
        { sqid: 3, q_type: 3, q_desc: "<p>极限偏差包括________偏差和________偏差。</p>",
          optionJsons: [{ number: "1", option: null }] },
      ] }] } });
    }
    if (u.includes("gettestpaperofimage")) return response({ errcode: 200, data: { attrlist: [] } });
    if (u.includes("saveQuestionRecord")) {
      stats.saveCalls += 1;
      try { stats.saves.push(JSON.parse(String(init && init.body || "{}"))); } catch { /* ignore */ }
      return response({ code: 200, data: { flag: 1 } });
    }
    if (u.includes("gettaskmodule")) {
      return response({ errcode: 200, data: [{ taskModuleInfos: [{ tmid: 575932, tc_name: "测试课程", tt_name: "测试班级" }] }] });
    }
    return response({ errcode: 200, data: [] });
  };
})();
`;

const results = [];
function check(name, ok, extra = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? "  " + extra : ""}`);
}

const { chromium } = loadPlaywright();
const ctx = await chromium.launchPersistentContext(
  path.join(os.tmpdir(), "yzj-v2-test-profile"),
  {
    headless: true,
    executablePath: process.env.YZJ_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--no-first-run", "--no-default-browser-check"],
  },
);
await ctx.addInitScript(SHIM + "\n" + code);

const page = await ctx.newPage();
await page.route("**/stud_task.html*", (route) => route.fulfill({
  status: 200,
  contentType: "text/html; charset=utf-8",
  body: "<!doctype html><html><body><ul id='teachtaskInfo'></ul></body></html>",
}));
await page.route("**/*.js", (route) => route.abort());
await page.goto("https://www.csgmooc.com/spoc/html/stud_task.html", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => window.__yzj && window.__v2stub, null, { timeout: 30000 });

const logic = await page.evaluate(async () => {
  const y = window.__yzj;
  localStorage.clear();
  localStorage.setItem("yzj_apiKey", JSON.stringify("sk-test"));
  localStorage.setItem("yzj_useBank", "true");
  localStorage.setItem("yzj_bankLearn", "false");
  localStorage.setItem("yzj_delayEnabled", "false");
  const q = { type: 3, blanks: 1, desc: "极限偏差包括________偏差和________偏差。", options: [] };
  let normalized = "";
  let normalizeError = "";
  try { normalized = y.normalizeAnswer(q, "上极限偏差#CSG#下极限偏差", 123); } catch (e) { normalizeError = e.message; }
  const instruction = y.typeInstruction(q);

  let judged = null;
  let written = null;
  let judgeError = "";
  try {
    const info = {
      tmid: "575932", sclassid: "476460", tcid: "176579", ttid: "11341",
      submitId: "777", name: "综合练习一", title: "1", homeworkid: "",
    };
    judged = await y.judgeTask(info);
    written = await y.writeTask(info, judged.questions, judged.byNo);
  } catch (e) {
    judgeError = e.message;
  }
  return {
    version: y.VERSION,
    normalized,
    normalizeError,
    instruction,
    judged: judged ? {
      byNo: judged.byNo,
      missing: judged.missing,
      failedNos: judged.failedNos,
      incomplete: judged.incomplete,
    } : null,
    judgeError,
    written,
    saveCalls: window.__v2stub.saveCalls,
    saves: window.__v2stub.saves,
    aiCalls: window.__v2stub.aiCalls,
  };
});

check("2.0 malformed 1-input blank: two model segments collapse into one answer",
  logic.normalized === "上极限偏差，下极限偏差" && !logic.normalizeError,
  JSON.stringify({ normalized: logic.normalized, error: logic.normalizeError }));
check("2.0 malformed blank prompt: tells model the page has only one input",
  /只有\s*1\s*个输入框/.test(logic.instruction) && /合并为一个/.test(logic.instruction),
  logic.instruction);
check("2.0 malformed one question: other valid questions remain written",
  !logic.judgeError && logic.judged && logic.judged.byNo[1] === "A"
    && logic.judged.byNo[3] === "上极限偏差，下极限偏差"
    && !logic.judged.byNo[2] && logic.judged.missing.includes(2)
    && logic.judged.failedNos.includes(2) && logic.judged.incomplete === true,
  JSON.stringify({ judged: logic.judged, error: logic.judgeError }));
check("2.0 malformed one question: save requests contain only valid questions",
  logic.written && logic.written.ok === 2 && logic.saveCalls === 2
    && logic.saves.map((x) => x.questionId).join(",") === "1,3"
    && logic.saves[1].answerStr === "上极限偏差，下极限偏差",
  JSON.stringify({ written: logic.written, saveCalls: logic.saveCalls, saves: logic.saves }));

const direct = await ctx.newPage();
await direct.route("**/spoc4/**", (route) => route.fulfill({
  status: 200,
  contentType: "text/html; charset=utf-8",
  body: "<!doctype html><html><body><div class='answer-title'>当前试卷</div></body></html>",
}));
await direct.route("**/*.js", (route) => route.abort());
await direct.goto("https://www.csgmooc.com/spoc4/#/spoc4-pc/classroom/student-test?code=test", {
  waitUntil: "domcontentloaded", timeout: 60000,
});
await direct.waitForFunction(() => window.__yzj && window.__v2stub, null, { timeout: 30000 });
const directResult = await direct.evaluate(async () => {
  localStorage.setItem("yzj_apiKey", JSON.stringify("sk-test"));
  localStorage.setItem("yzj_useBank", "true");
  localStorage.setItem("yzj_delayEnabled", "false");
  window.__v2stub.paperMode = "direct";
  window.__v2stub.answerMode = "ok";
  const original = performance.getEntriesByType.bind(performance);
  performance.getEntriesByType = (type) => {
    if (type !== "resource") return original(type);
    return [
      { name: "https://www.csgmooc.com/uni-gateway/jxapi2/student/testvalidatedetail/getModuleStatusAndLastTime?tmid=575932&sclassid=476460" },
      { name: "https://www.csgmooc.com/uni-gateway/jxapi2/student/testvalidatedetail/v2/getquestionsum?tmid=575932&scid=176579" },
    ];
  };
  window.__yzj.openTaskAnswer();
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 100));
    if (window.__v2stub.aiCalls > 0) break;
  }
  await new Promise((r) => setTimeout(r, 300));
  return {
    aiCalls: window.__v2stub.aiCalls,
    logTail: window.__yzj.logText().split("\n").slice(-10),
    mask: !!document.querySelector(".yzj-mask"),
  };
});
check("2.0 direct test URL: task context is recovered from the page itself",
  directResult.aiCalls > 0 && directResult.mask,
  JSON.stringify(directResult));

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await ctx.close();
process.exit(failed.length ? 1 : 0);
