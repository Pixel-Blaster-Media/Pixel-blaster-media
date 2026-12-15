import Link from "next/link";

import {
  serializeWizardState,
  stepCompleteness,
  WIZARD_STEPS,
  type StepId,
  type WizardState,
} from "@/lib/booking/wizard-state";

/**
 * Forward actions from Property must validate and save the edited form.
 * On the service picker only the live cart owns the Continue destination.
 *
 * Labels remain visible and accessible at every viewport size.
 */
export default function Stepper({
  current,
  state,
}: {
  current: StepId;
  state: WizardState;
}) {
  const completeness = stepCompleteness(state);
  const urlSuffix = buildQuerySuffix(state);

  return (
    <ol className="booking-refresh-steps" aria-label="Booking progress">
      {WIZARD_STEPS.map((step) => {
        const isCurrent = step.id === current;
        const isDone = isStepDone(step.id, completeness);
        const isReachable = step.id <= completeness.maxReachable;
        const content = (
          <>
            <span className="booking-refresh-step-number" aria-hidden="true">
              {isDone && !isCurrent ? "✓" : step.id}
            </span>
            <span>{step.label}</span>
          </>
        );
        return (
          <li key={step.id} data-current={isCurrent} data-done={isDone}>
            {current === 2 && isReachable && step.id > current ? (
              <button type="submit" form="booking-property" title="Save property and check availability">
                {content}
              </button>
            ) : current !== 1 && isReachable && !isCurrent ? (
              <Link href={step.path + urlSuffix}>{content}</Link>
            ) : (
              <span aria-current={isCurrent ? "step" : undefined}>{content}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function isStepDone(
  step: StepId,
  c: ReturnType<typeof stepCompleteness>,
): boolean {
  if (step === 1) return c.step1;
  if (step === 2) return c.step2;
  if (step === 3) return c.step3;
  return false; // step 4 is the submit step; only "done" after redirect
}

function buildQuerySuffix(state: WizardState): string {
  const params = serializeWizardState(state);
  const q = params.toString();
  return q ? `?${q}` : "";
}
