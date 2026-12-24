/**
 * Seeds 4 realistic demo businesses (Boutique US, Dental/Beauty Clinic UK, Home Repair AU, Bakery US)
 * plus ~6 weeks of realistic activity so the dashboard, ROI counters and value reports have data.
 *
 * Run: npm run db:seed                  (re-running replaces the seeded demo businesses)
 *      npx tsx prisma/seed.ts --if-empty  (used by render.yaml: does nothing once any demo business exists)
 */
import { PrismaClient } from "@prisma/client";
import { PRESET_LIST } from "../src/lib/demo/presets";
import { tenantInput } from "../src/lib/services/tenants";

const prisma = new PrismaClient();

// Small deterministic PRNG so seeded stats are stable between runs.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST_NAMES = ["Ashley", "Brandon", "Chloe", "Daniel", "Emma", "Liam", "Olivia", "Noah", "Sophie", "Jack", "Mia", "Ethan", "Grace", "Lucas", "Zoe", "Ryan"];

type Script = Array<["customer" | "ai" | "owner" | "system", string]>;

const SCRIPTS: Record<string, Script[]> = {
  boutique: [
    [["customer", "hm for the satin slip dress?"], ["ai", "The Satin Slip Dress is $58 and comes in champagne, black and emerald, sizes XS-XL 💕 Order here: https://lunaandco.example/shop"], ["customer", "do you have emerald in small?"], ["ai", "Yes, emerald in small is available! Want me to hold one for 24 hours?"]],
    [["customer", "Do you ship to Canada?"], ["ai", "Yes! Canada ships in 5-8 days for $15. Anything I can help you pick out?"]],
    [["customer", "I'll take the gold hoops and the mini bag, how do I pay?"], ["ai", "Love that combo! Jasmine will send you a secure payment link in just a moment 💕"], ["system", "Owner alerted (sms, email) — AI paused: Ready to buy / book"]],
  ],
  clinic: [
    [["customer", "How much is teeth whitening?"], ["ai", "We offer a Home Whitening Kit for £295 (custom trays, results in 2 weeks) or In-Chair Whitening for £450 in a single 90 minute session. Book online: https://glowclinic.example/book"]],
    [["customer", "Can I get a hygienist appointment Thursday evening?"], ["ai", "Yes, we're open until 8pm on Thursdays. A Scale & Polish is £75. You can pick a time here: https://glowclinic.example/book"], ["customer", "booked for 6:30 thanks!"], ["ai", "Wonderful, see you Thursday! 😊"]],
    [["customer", "I have really bad tooth pain and my face is swollen, can someone call me"], ["ai", "I'm so sorry you're in pain. I've alerted Dr. Shah's team and someone will call you shortly. If the swelling spreads or you have trouble breathing, call 111 or go to A&E."], ["system", "Owner alerted (sms, whatsapp, email) — AI paused: Customer asked for a person"]],
  ],
  ph_salon: [
    [["customer", "magkano po rebond?"], ["ai", "Hi po! Our Hair Rebond is ₱2,500 to ₱4,500 depending on length (short ₱2,500, medium ₱3,500, long ₱4,500). Gaano po kahaba ang hair ninyo?"], ["customer", "medium lang po"], ["ai", "Medium po is ₱3,500, around 4 to 5 hours. ₱500 GCash deposit to confirm. Book here: https://gandalounge.example/book"]],
    [["customer", "Open po kayo Sunday?"], ["ai", "Yes po, Sunday 10 AM to 7 PM. Walk-ins welcome, pero mas okay po mag-book para priority kayo!"]],
    [["customer", "Hi! Bridal package inquiry po, can someone call me?"], ["ai", "Congratulations po! Ate Joy will call you shortly to discuss the bridal package."], ["system", "Owner alerted (sms, email) — AI paused: Customer asked for a person"]],
  ],
  home_repair: [
    [["customer", "How much to fix a leaking tap?"], ["ai", "A leaking tap repair is $149 (parts extra). What suburb are you in, and can you send a quick photo?"], ["customer", "Marrickville, sending now"], ["ai", "Cheers! Marrickville is in our area. Book a time here: https://handyheroes.example/book"]],
    [["customer", "Water is pouring through my ceiling!! Need someone ASAP"], ["ai", "That sounds urgent. Turn off your water at the mains if you can. I've alerted Mick and he'll call you right now."], ["system", "Owner alerted (sms) — AI paused: Ready to buy / book"]],
  ],
  bakery: [
    [["customer", "How much is a custom birthday cake?"], ["ai", "Our custom birthday cakes are $65 for a 6\" (serves 8-10) or $85 for an 8\" (serves 12-16). We need 72 hours notice and a 50% deposit 🎂"], ["customer", "8 inch for Saturday please, chocolate"], ["ai", "Yum! Marco will confirm your chocolate 8\" for Saturday and send the deposit link shortly."], ["system", "Owner alerted (sms) — AI paused: Ready to buy / book"]],
    [["customer", "Are you open Sunday?"], ["ai", "Yes! Sundays we're open 8am to 12pm. Come early for sourdough, it sells out by noon 🥐"]],
  ],
};

async function seedActivity(tenantId: string, key: string, countryDial: string, seed: number) {
  const rand = mulberry32(seed);
  const now = Date.now();
  const days = 45;
  const scripts = SCRIPTS[key] ?? [];
  for (let i = 0; i < 26; i++) {
    const at = new Date(now - Math.floor(rand() * days * 86_400_000));
    const local = String(Math.floor(rand() * 9_000_000) + 1_000_000);
    const phone =
      countryDial === "44" ? `+447700${local.slice(0, 6)}` : countryDial === "61" ? `+614915${local.slice(0, 5)}` : countryDial === "63" ? `+63917${local}` : `+1617${local}`;
    const name = rand() > 0.4 ? FIRST_NAMES[Math.floor(rand() * FIRST_NAMES.length)]! : null;
    const channel = rand() < 0.5 ? "sms" : rand() < 0.6 ? "messenger" : "instagram";
    const contact = await prisma.contact.create({
      data: {
        tenantId,
        name,
        ...(channel === "sms" ? { phone } : channel === "messenger" ? { psid: `seed-psid-${seed}-${i}` } : { igsid: `seed-igsid-${seed}-${i}` }),
        createdAt: at,
      },
    });
    const missed = channel === "sms" && rand() < 0.7;
    if (missed) {
      await prisma.callEvent.create({
        data: {
          tenantId,
          callSid: `CAseed${seed}${i}${Math.floor(rand() * 1e9)}`,
          fromPhone: phone,
          toPhone: "+10000000000",
          status: rand() < 0.3 ? "busy" : "no-answer",
          missed: true,
          reason: rand() < 0.35 ? "after-hours" : "no-answer",
          textSent: true,
          createdAt: at,
        },
      });
    }
    const script = scripts[i % scripts.length] ?? [];
    const hasHandoff = script.some(([s]) => s === "system");
    const convo = await prisma.conversation.create({
      data: {
        tenantId,
        contactId: contact.id,
        channel,
        source: missed ? "missed_call" : "inbound",
        status: hasHandoff ? "paused" : "active",
        aiEnabled: !hasHandoff,
        pausedReason: hasHandoff ? "Ready to buy / book" : null,
        leadTemperature: hasHandoff ? "hot" : rand() < 0.6 ? "warm" : "cold",
        lastInboundAt: at,
        lastCustomerMessageAt: at,
        lastOutboundAt: at,
        handoffAt: hasHandoff ? at : null,
        createdAt: at,
        updatedAt: at,
      },
    });
    let t = at.getTime();
    for (const [sender, body] of script) {
      t += 20_000 + Math.floor(rand() * 90_000);
      await prisma.message.create({
        data: {
          tenantId,
          conversationId: convo.id,
          direction: sender === "customer" ? "inbound" : "outbound",
          sender,
          channel,
          body,
          status: sender === "customer" ? "received" : sender === "system" ? "note" : "sent",
          createdAt: new Date(t),
        },
      });
    }
    if (hasHandoff) {
      await prisma.handoffAlert.create({
        data: {
          tenantId,
          conversationId: convo.id,
          kind: "handoff",
          reason: "Ready to buy / book",
          summary: JSON.stringify([`${name ?? "Customer"} wants to buy/book`, `Said: "${script[script.length - 2]?.[1].slice(0, 80) ?? ""}"`, "Call or text them now to close the sale"]),
          channels: "sms",
          deliveredVia: "sms",
          createdAt: new Date(t),
        },
      });
    }
  }
}

async function main() {
  if (process.argv.includes("--if-empty") && (await prisma.tenant.count({ where: { isDemo: true } })) > 0) {
    console.log("Demo businesses already exist, nothing to seed");
    return;
  }
  const dial: Record<string, string> = { US: "1", GB: "44", AU: "61", PH: "63" };
  let seed = 7;
  for (const preset of PRESET_LIST) {
    const input = tenantInput.parse(preset.tenant);
    const existing = await prisma.tenant.findFirst({ where: { name: input.name, isDemo: true } });
    if (existing) await prisma.tenant.delete({ where: { id: existing.id } });
    const { catalogItems, faqs, alertChannels, commentReplyVariations, businessHours, ...rest } = input;
    const tenant = await prisma.tenant.create({
      data: {
        ...rest,
        slug: `demo-${preset.key.replace(/_/g, "-")}`,
        currency: input.currency ?? "USD",
        timezone: input.timezone ?? "America/New_York",
        quietHoursStart: input.quietHoursStart ?? "21:00",
        quietHoursEnd: input.quietHoursEnd ?? "08:00",
        alertChannels: alertChannels.join(","),
        commentReplyVariations: JSON.stringify(commentReplyVariations),
        businessHours: JSON.stringify(businessHours),
        catalogItems: { create: catalogItems.map((c, i) => ({ ...c, sortOrder: i })) },
        faqs: { create: faqs.map((f, i) => ({ ...f, sortOrder: i })) },
      },
    });
    await seedActivity(tenant.id, preset.key, dial[input.country] ?? "1", seed++);
    console.log(`Seeded ${tenant.name} (${tenant.country}, ${tenant.currency})`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
