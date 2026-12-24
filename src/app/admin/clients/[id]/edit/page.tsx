import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { ClientForm, type ClientFormValues } from "@/components/client-form";
import { safeJsonParse } from "@/lib/json";

export const dynamic = "force-dynamic";

export default async function EditClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await prisma.tenant.findUnique({
    where: { id },
    include: { catalogItems: { orderBy: { sortOrder: "asc" } }, faqs: { orderBy: { sortOrder: "asc" } } },
  });
  if (!t) notFound();
  const initial: ClientFormValues = {
    name: t.name,
    niche: t.niche,
    country: t.country,
    currency: t.currency,
    timezone: t.timezone,
    businessHours: safeJsonParse<Record<string, Array<[string, string]>>>(t.businessHours, {}),
    quietHoursStart: t.quietHoursStart,
    quietHoursEnd: t.quietHoursEnd,
    twilioNumber: t.twilioNumber ?? "",
    twilioAccountSid: t.twilioAccountSid ?? "",
    twilioAuthToken: t.twilioAuthToken ?? "",
    forwardingNumber: t.forwardingNumber ?? "",
    ringTimeoutSeconds: t.ringTimeoutSeconds,
    smsProvider: t.smsProvider === "android" ? "android" : "twilio",
    androidPhoneNumber: t.androidPhoneNumber ?? "",
    httpsmsApiKey: t.httpsmsApiKey ?? "",
    httpsmsWebhookKey: t.httpsmsWebhookKey ?? "",
    semaphoreSenderName: t.semaphoreSenderName ?? "",
    ignoredNumbers: t.ignoredNumbers.split(",").filter(Boolean).join(", "),
    privacyNoticeUrl: t.privacyNoticeUrl ?? "",
    firstMessageFooter: t.firstMessageFooter,
    metaPageId: t.metaPageId ?? "",
    metaPageAccessToken: t.metaPageAccessToken ?? "",
    instagramAccountId: t.instagramAccountId ?? "",
    ownerName: t.ownerName,
    ownerPhone: t.ownerPhone ?? "",
    ownerEmail: t.ownerEmail ?? "",
    ownerWhatsapp: t.ownerWhatsapp ?? "",
    alertChannels: t.alertChannels.split(",").filter(Boolean),
    alphaSenderId: t.alphaSenderId ?? "",
    bookingLink: t.bookingLink ?? "",
    orderLink: t.orderLink ?? "",
    website: t.website ?? "",
    address: t.address ?? "",
    brandTone: t.brandTone,
    customPrompt: t.customPrompt,
    missedCallTemplate: t.missedCallTemplate,
    afterHoursTemplate: t.afterHoursTemplate,
    avgOrderValue: t.avgOrderValue,
    closeRate: t.closeRate,
    monthlyFee: t.monthlyFee,
    cooldownMinutes: t.cooldownMinutes,
    followUpHours: t.followUpHours,
    autoResumeHours: t.autoResumeHours,
    dataRetentionDays: t.dataRetentionDays,
    missedCallEnabled: t.missedCallEnabled,
    smsAiEnabled: t.smsAiEnabled,
    messengerEnabled: t.messengerEnabled,
    instagramEnabled: t.instagramEnabled,
    commentToDmEnabled: t.commentToDmEnabled,
    followUpEnabled: t.followUpEnabled,
    commentKeywords: t.commentKeywords,
    commentReplyVariations: safeJsonParse<string[]>(t.commentReplyVariations, []),
    isDemo: t.isDemo,
    active: t.active,
    catalogItems: t.catalogItems.map(({ name, price, description, category, available }) => ({ name, price, description, category, available })),
    faqs: t.faqs.map(({ question, answer }) => ({ question, answer })),
  };
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Edit {t.name}</h1>
      <ClientForm initial={initial} tenantId={t.id} />
    </div>
  );
}
