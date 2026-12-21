import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { run } from "./delivery-fixture.mjs";
const root = new URL("../../../../", import.meta.url);
const compile = (s) =>
  ts.transpileModule(s, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
function ast(path) {
  return ts.createSourceFile(
    path,
    readFileSync(new URL(path, root), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}
const assistant = ast("app/admin/assistant/actions.ts");
const fn = assistant.statements.find(
  (n) => ts.isFunctionDeclaration(n) && n.name?.text === "executeConfirmedAssistantAction",
);
const ui = ast("app/admin/bookings/[id]/DeliveryApproval.tsx");
let callback;
function visit(n) {
  if (
    ts.isCallExpression(n) &&
    n.expression.getText(ui) === "run" &&
    n.getText(ui).includes("sendDeliveryReadyEmail")
  )
    callback = n.arguments[0];
  ts.forEachChild(n, visit);
}
visit(ui);
// Execute the actual UI transition callback, observing the alert/message state.
for (const outcome of [
  { ok: true, recipientCount: 1 },
  { ok: false, error: "Delivery email could not be sent." },
  { ok: false, error: "Email skipped." },
  { ok: false, error: "Sent but receipt failed." },
]) {
  test(`warning reaches assistant and UI: ${outcome.error ?? "success"}`, async () => {
    const billingWarning = "SENTINEL_BILLING_ATTENTION";
    const approval = { when: "", previousId: null, fingerprint: "fixture-review", confirmed: false };
    const context = {
      sendDeliveryReadyEmail: async (id, extra, review) => {
        assert.equal(id, "fixture");
        assert.equal(extra, "");
        assert.equal(review.fingerprint, approval.fingerprint);
        return { ...outcome, billingWarning };
      },
      bookingId: "fixture",
      action: "approve",
      r: { ...approval, photoApproval: true },
      options: { extras: "", when: "", confirmed: true, hold: false },
      job: null,
      // submit() takes this lock before entering the transition callback.
      submitting: { current: true },
      top: { current: null },
      report: (notice) => {
        context.message = notice.text;
        context.error = notice.error;
      },
      router: { refresh() {} },
    };
    vm.runInNewContext(
      compile(fn.getText(assistant) + "\nglobalThis.execute=executeConfirmedAssistantAction;"),
      context,
    );
    const result = await context.execute(
      {},
      { type: "send_delivery_email", bookingId: "fixture", deliveryApproval: approval },
    );
    assert.ok(result.message.includes(billingWarning), "assistant warning missing");
    assert.equal(result.ok, outcome.ok);
    if (!outcome.ok) assert.ok(result.message.includes(outcome.error));
    vm.runInNewContext(compile("globalThis.run=" + callback.getText(ui)), context);
    await context.run();
    assert.equal(context.submitting.current, false, "delivery controls stayed locked");
    assert.ok(context.message?.includes(billingWarning), "UI warning missing");
    assert.equal(context.error, !outcome.ok);
    if (!outcome.ok) {
      assert.ok(context.message.includes(outcome.error));
      assert.ok(!context.message.includes("Delivery email sent."));
    }
  });
}
for (const [name, sent, receipt] of [
  ["rejected", { ok: false }, null],
  ["skipped", { ok: true, skipped: true }, null],
  ["receipt failure", { ok: true }, { code: "23505" }],
])
  test(`delivery preserves billing warning on ${name}`, async () => {
    const { result } = await run(sent, true, receipt);
    assert.equal(result.ok, false);
    assert.match(result.billingWarning ?? "", /billing needs attention/);
  });
