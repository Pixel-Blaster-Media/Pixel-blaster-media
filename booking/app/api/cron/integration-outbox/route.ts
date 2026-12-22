import { NextResponse } from "next/server";
import { finalsCronAuthorized, runFinalsDispatch } from '@/lib/media/finals/dispatcher';
import { createProductionFinalsRuntime } from '@/lib/media/finals/production';

import { runCatalogStreamCleanup } from "@/lib/booking/catalog-stream-cleanup";
import { dispatchLifecycleNotices } from "@/lib/booking/lifecycle-notices";
import { runScheduledIntegrationOutbox } from "@/lib/integrations/scheduler";
import {
  integrationOutboxDispatchEnabled,
  parseDispatchWatermark,
} from "@/lib/integrations/scheduler-core";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request:Request){
  if (!finalsCronAuthorized(request, process.env.CRON_SECRET)) return scheduledWork(request);
  const [main, videos] = await Promise.allSettled([
    scheduledWorkWithBalances(request),
    import("@/lib/booking/video-recovery").then(m => m.completeBookingVideos()),
  ]);
  if (videos.status === "rejected") console.warn("[videos] Some uploads need another check.");
  return main.status === "fulfilled" ? main.value : NextResponse.json({ok:false},{status:503});
}

async function scheduledWorkWithBalances(request: Request) {
  if (!process.env.QUICKBOOKS_CLIENT_ID || !process.env.QUICKBOOKS_CLIENT_SECRET ||
      !finalsCronAuthorized(request,process.env.CRON_SECRET)) return scheduledWork(request);
  const [main, balances] = await Promise.allSettled([
    scheduledWork(request), import("@/lib/integrations/quickbooks/sync").then(m => m.checkBalances()),
  ]);
  if (balances.status === "rejected" || balances.value.failed) {
    console.warn("[qbo] One or more invoice checks need review.");
  }
  if (main.status === "rejected") return NextResponse.json({ok:false},{status:503});
  return main.value;
}

async function scheduledWork(request:Request){
  if((process.env.LIGHTROOM_SYNC_ENABLED==="true" || process.env.LIGHTROOM_SYNC_ENABLED==="studio") && finalsCronAuthorized(request,process.env.CRON_SECRET)){
    const [main,sync]=await Promise.allSettled([existingSchedule(request),import("@/lib/integrations/lightroom/jobs").then(m=>m.tick())]);
    if(main.status==="rejected"||sync.status==="rejected")return NextResponse.json({ok:false},{status:503});
    return main.value;
  }
  return existingSchedule(request);
}
async function existingSchedule(request:Request){
  if(process.env.LISTING_DELIVERY_AUTOMATION!=="true" || !finalsCronAuthorized(request,process.env.CRON_SECRET))return existingTasks(request);
  const [main,delivery]=await Promise.allSettled([existingTasks(request),runDelivery()]);
  if(delivery.status==="rejected")return NextResponse.json({ok:false,error:"Listing delivery check failed."},{status:503});
  return main.status==="fulfilled"?main.value:NextResponse.json({ok:false},{status:503});
}

async function runDelivery(){
  const end=Date.now()+30_000;
  const {tick}=await import("@/lib/listing-workflow/queue");
  const {runWithVerifiedAdminActionContext}=await import("@/lib/auth/admin-action-context");
  const {createDeliveryInvoice}=await import("@/app/admin/bookings/[id]/actions");
  // tick verifies the stored approver's active membership before this call.
  return tick((id,admin)=>runWithVerifiedAdminActionContext(admin,()=>createDeliveryInvoice(id)),end);
}

async function existingTasks(request:Request){
  if(process.env.PHOTO_FINALS_DISPATCH_ENABLED!=='true'||!finalsCronAuthorized(request,process.env.CRON_SECRET))return runOutbox(request);
  // Join both bounded tasks before returning; never detach finals work on errors.
  const [outbox,finals]=await Promise.allSettled([runOutbox(request),runFinalsDispatch(process.env,createProductionFinalsRuntime)]);
  if(finals.status!=='fulfilled'||!finals.value.ok)return NextResponse.json({ok:false,error:'Photo finals dispatch unconfirmed.'},{status:503});
  return outbox.status==='fulfilled'?outbox.value:NextResponse.json({ok:false},{status:503});
}

async function runOutbox(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "Scheduled integration dispatch is unavailable." },
      { status: 503 },
    );
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401 },
    );
  }
  if (!integrationOutboxDispatchEnabled(
    process.env.INTEGRATION_OUTBOX_DISPATCH_ENABLED,
  )) {
    try {
      const streamCleanup = await runCatalogStreamCleanup();
      return NextResponse.json({ ok: streamCleanup.ok, enabled: false, streamCleanup });
    } catch {
      return NextResponse.json(
        { ok: false, enabled: false, error: "Scheduled Stream cleanup failed." },
        { status: 500 },
      );
    }
  }

  let dispatchNotBefore: string;
  try {
    dispatchNotBefore = parseDispatchWatermark(
      process.env.INTEGRATION_OUTBOX_DISPATCH_NOT_BEFORE,
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Scheduled integration dispatch watermark is unavailable." },
      { status: 503 },
    );
  }
  try {
    const [result, streamCleanup, lifecycleNotices] = await Promise.all([
      runScheduledIntegrationOutbox({ dispatchNotBefore }),
      runCatalogStreamCleanup().catch(() => ({
        ok: false,
        reconciled: 0,
        attempted: 0,
        cleaned: 0,
        retryable: 0,
        providerUnknown: 0,
      })),
      dispatchLifecycleNotices({ dispatchNotBefore }),
    ]);
    return NextResponse.json({ ...result, ok: result.ok && lifecycleNotices.ok, enabled: true, streamCleanup, lifecycleNotices });
  } catch {
    console.error("[integration-outbox-cron] scheduler failed", {
      kind: "scheduler_failure",
    });
    return NextResponse.json(
      { ok: false, error: "Scheduled integration dispatch failed." },
      { status: 500 },
    );
  }
}
