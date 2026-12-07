import type { TenantInput } from "../services/tenants";
import { countryProfile } from "../regions";

/**
 * Realistic sample businesses. Used by the database seed AND by the /demo simulator
 * (as templates when a prospect's own business name + products are typed in).
 */
export type PresetKey = "boutique" | "clinic" | "home_repair" | "bakery";

const weekdays = (open: string, close: string) => ({ mon: [[open, close]], tue: [[open, close]], wed: [[open, close]], thu: [[open, close]], fri: [[open, close]] }) as Record<string, Array<[string, string]>>;

export interface Preset {
  key: PresetKey;
  label: string;
  emoji: string;
  tagline: string;
  tenant: TenantInput;
  sampleQuestions: string[];
}

export const PRESETS: Record<PresetKey, Preset> = {
  boutique: {
    key: "boutique",
    label: "Online Boutique / FB & IG Seller",
    emoji: "👗",
    tagline: "Sells dresses, sets and accessories through Instagram & Facebook",
    sampleQuestions: ["hm for the satin slip dress?", "Is the linen set available in medium?", "Do you ship to Canada?", "I'll take the gold hoops, how do I pay?"],
    tenant: {
      name: "Luna & Co. Boutique",
      niche: "online boutique / Instagram clothing seller",
      country: "US",
      currency: "USD",
      timezone: "America/Chicago",
      businessHours: { ...weekdays("10:00", "18:00"), sat: [["10:00", "16:00"]], sun: [] },
      quietHoursStart: "21:00",
      quietHoursEnd: "08:00",
      twilioNumber: null,
      twilioAccountSid: null,
      twilioAuthToken: null,
      forwardingNumber: null,
      ringTimeoutSeconds: 20,
      metaPageId: null,
      metaPageAccessToken: null,
      instagramAccountId: null,
      ownerName: "Jasmine",
      ownerPhone: "+15125550142",
      ownerEmail: "jasmine@lunaandco.example",
      ownerWhatsapp: null,
      alertChannels: ["sms", "email"],
      alphaSenderId: null,
      bookingLink: null,
      orderLink: "https://lunaandco.example/shop",
      website: "https://lunaandco.example",
      address: "Online store, local pickup in South Austin, TX",
      brandTone: "bubbly, friendly and stylish, like texting a best friend who works in fashion",
      customPrompt:
        "Always mention sizes run true to size. Push the bundle when someone asks about 2+ items. For holds, we hold items for 24 hours with payment link.",
      missedCallTemplate: "Hey! It's {business} 💕 Sorry we missed your call! What can we help you find? Shop here: {link}",
      afterHoursTemplate: "Hey! It's {business} 💕 We're closed right now but we got your call. Text us what you're looking for and we'll help right away! {link}",
      avgOrderValue: 68,
      closeRate: 0.35,
      monthlyFee: 197,
      cooldownMinutes: 60,
      followUpHours: 4,
      dataRetentionDays: 365,
      missedCallEnabled: true,
      smsAiEnabled: true,
      messengerEnabled: true,
      instagramEnabled: true,
      commentToDmEnabled: true,
      followUpEnabled: true,
      commentKeywords: "price,how much,hm,hmu,link,cost,available,size,sizes,interested,info,dm,pm",
      commentReplyVariations: [
        "Hi {name}! Just sent you a DM with the price & sizes 💕",
        "Check your DMs {name}! ✨",
        "Sent you the details {name}, go check your inbox! 🛍️",
        "Yay {name}! DM sent with everything you need 💌",
      ],
      isDemo: true,
      active: true,
      catalogItems: [
        { name: "Satin Slip Dress", price: "$58", description: "Champagne, black, emerald. Sizes XS-XL", category: "Dresses", available: true },
        { name: "Linen Two-Piece Set", price: "$64", description: "Oatmeal or sage. Sizes S-XL", category: "Sets", available: true },
        { name: "Ribbed Bodycon Midi", price: "$42", description: "Black, mocha. Sizes XS-L", category: "Dresses", available: true },
        { name: "Oversized Denim Jacket", price: "$72", description: "Vintage wash, one size", category: "Outerwear", available: false },
        { name: "Gold Chunky Hoops", price: "$24", description: "18k gold plated, hypoallergenic", category: "Accessories", available: true },
        { name: "Mini Shoulder Bag", price: "$38", description: "Vegan leather, 4 colors", category: "Accessories", available: true },
        { name: "Bundle: Any 2 Tops", price: "$50", description: "Mix & match any two tops", category: "Bundles", available: true },
      ],
      faqs: [
        { question: "Do you ship and how long does it take?", answer: "Yes! We ship US-wide in 2-4 business days for $6, free over $100. Canada ships in 5-8 days for $15." },
        { question: "What is your return policy?", answer: "Exchanges or store credit within 14 days, unworn with tags. Sale items are final sale." },
        { question: "How do I pay?", answer: "Order on our website, or we can send you a secure payment link. We accept cards, Apple Pay, PayPal and Afterpay." },
        { question: "Can I pick up locally?", answer: "Yes, free local pickup in South Austin, Tue-Sat. We'll text you the address once your order is ready." },
        { question: "Do sizes run true?", answer: "Sizes run true to size. Model is 5'7\" wearing a small. Happy to share measurements!" },
      ],
    },
  },
  clinic: {
    key: "clinic",
    label: "Salon / Dental & Beauty Clinic",
    emoji: "🦷",
    tagline: "Dental & aesthetics clinic taking bookings for whitening, cleans and injectables",
    sampleQuestions: ["How much is teeth whitening?", "Can I book a check-up Saturday morning?", "Do you take NHS patients?", "I've got really bad tooth pain, can someone call me?"],
    tenant: {
      name: "Glow Dental & Aesthetics",
      niche: "dental and beauty clinic",
      country: "GB",
      currency: "GBP",
      timezone: "Europe/London",
      businessHours: { ...weekdays("08:30", "18:00"), thu: [["08:30", "20:00"]], sat: [["09:00", "14:00"]], sun: [] },
      quietHoursStart: "20:00",
      quietHoursEnd: "08:00",
      twilioNumber: null,
      twilioAccountSid: null,
      twilioAuthToken: null,
      forwardingNumber: null,
      ringTimeoutSeconds: 20,
      metaPageId: null,
      metaPageAccessToken: null,
      instagramAccountId: null,
      ownerName: "Dr. Priya Shah",
      ownerPhone: "+447700900321",
      ownerEmail: "reception@glowclinic.example",
      ownerWhatsapp: "+447700900321",
      alertChannels: ["sms", "whatsapp", "email"],
      alphaSenderId: "GlowClinic",
      bookingLink: "https://glowclinic.example/book",
      orderLink: null,
      website: "https://glowclinic.example",
      address: "14 Market Street, Manchester M1 1PT",
      brandTone: "calm, reassuring and professional, with a warm personal touch",
      customPrompt:
        "Never give medical or dental diagnoses. For pain, swelling, bleeding or trauma, treat as urgent: advise calling 111 or A&E if severe and hand off to the team immediately. Injectables require a consultation first.",
      missedCallTemplate: "Hi, this is {business}. Sorry we missed your call! How can we help? You can also book online: {link}",
      afterHoursTemplate: "Hi, this is {business}. We're closed right now but got your call. Text us here and we'll help, or book online: {link}",
      avgOrderValue: 180,
      closeRate: 0.4,
      monthlyFee: 249,
      cooldownMinutes: 120,
      followUpHours: 3,
      dataRetentionDays: 730,
      missedCallEnabled: true,
      smsAiEnabled: true,
      messengerEnabled: true,
      instagramEnabled: true,
      commentToDmEnabled: true,
      followUpEnabled: true,
      commentKeywords: "price,how much,cost,book,booking,available,appointment,info,dm",
      commentReplyVariations: ["Hi {name}! We've sent you a DM with prices and availability 😊", "Thanks {name}! Check your inbox for details ✨", "We've messaged you {name}! 💬"],
      isDemo: true,
      active: true,
      catalogItems: [
        { name: "New Patient Exam & X-rays", price: "£65", description: "Full check-up with digital X-rays", category: "Dental", available: true },
        { name: "Scale & Polish (Hygienist)", price: "£75", description: "30 minute hygiene appointment", category: "Dental", available: true },
        { name: "Teeth Whitening (Home Kit)", price: "£295", description: "Custom trays + gel, results in 2 weeks", category: "Cosmetic", available: true },
        { name: "In-Chair Whitening", price: "£450", description: "Single 90 minute session", category: "Cosmetic", available: true },
        { name: "Composite Bonding", price: "from £180 per tooth", description: "Reshape chips and gaps", category: "Cosmetic", available: true },
        { name: "Anti-Wrinkle Injections (1 area)", price: "£150", description: "Consultation required first", category: "Aesthetics", available: true },
        { name: "Lip Filler 0.5ml", price: "£180", description: "Consultation required first", category: "Aesthetics", available: true },
        { name: "Emergency Appointment", price: "£95", description: "Same-day pain relief appointment", category: "Dental", available: true },
      ],
      faqs: [
        { question: "Do you accept NHS patients?", answer: "We're a private clinic, but we offer 0% finance on treatments over £500 and a membership plan from £14.95/month." },
        { question: "Is there parking?", answer: "Yes, NCP Market Street car park is a 2 minute walk. We're also 5 minutes from Piccadilly station." },
        { question: "What is your cancellation policy?", answer: "Please give us 24 hours notice. Late cancellations may be charged a £30 fee." },
        { question: "Do I need a consultation for injectables?", answer: "Yes, all aesthetic treatments start with a free 15 minute consultation with Dr. Shah." },
        { question: "Do you offer payment plans?", answer: "Yes, 0% finance over 6-12 months on treatments over £500, subject to approval." },
      ],
    },
  },
  home_repair: {
    key: "home_repair",
    label: "Home Repair / Trades Service",
    emoji: "🔧",
    tagline: "Handyman & plumbing team quoting jobs and booking call-outs",
    sampleQuestions: ["How much to fix a leaking tap?", "Can someone come out tomorrow morning?", "Do you do bathroom renos?", "Water is pouring through my ceiling!!"],
    tenant: {
      name: "Handy Heroes Home Repairs",
      niche: "home repair, handyman and plumbing service",
      country: "AU",
      currency: "AUD",
      timezone: "Australia/Sydney",
      businessHours: { ...weekdays("07:00", "17:00"), sat: [["08:00", "12:00"]], sun: [] },
      quietHoursStart: "20:00",
      quietHoursEnd: "09:00",
      twilioNumber: null,
      twilioAccountSid: null,
      twilioAuthToken: null,
      forwardingNumber: null,
      ringTimeoutSeconds: 18,
      metaPageId: null,
      metaPageAccessToken: null,
      instagramAccountId: null,
      ownerName: "Mick",
      ownerPhone: "+61491570110",
      ownerEmail: "jobs@handyheroes.example",
      ownerWhatsapp: null,
      alertChannels: ["sms"],
      alphaSenderId: "HandyHero",
      bookingLink: "https://handyheroes.example/book",
      orderLink: null,
      website: "https://handyheroes.example",
      address: "Servicing Sydney Inner West & Eastern Suburbs",
      brandTone: "friendly, straight-talking Aussie tradie, reassuring and practical",
      customPrompt:
        "Always ask for the suburb and a photo of the problem for quotes. Burst pipes, flooding, gas smells or no hot water are emergencies: hand off immediately. Prices are labour estimates; parts are extra.",
      missedCallTemplate: "G'day, it's {business}! Sorry we missed your call, we're probably on a job. What needs fixing? Book here: {link}",
      afterHoursTemplate: "G'day, it's {business}. We're off the tools for the day but got your call. Text us what needs fixing and your suburb and we'll sort you out! {link}",
      avgOrderValue: 420,
      closeRate: 0.3,
      monthlyFee: 299,
      cooldownMinutes: 60,
      followUpHours: 2,
      dataRetentionDays: 365,
      missedCallEnabled: true,
      smsAiEnabled: true,
      messengerEnabled: true,
      instagramEnabled: false,
      commentToDmEnabled: true,
      followUpEnabled: true,
      commentKeywords: "price,how much,quote,cost,available,book,info,dm",
      commentReplyVariations: ["Cheers {name}! Sent you a message with the details 👍", "Thanks {name}, check your inbox mate! 🔧"],
      isDemo: true,
      active: true,
      catalogItems: [
        { name: "Call-out + First Hour", price: "$129", description: "Standard call-out within service area", category: "Service", available: true },
        { name: "Each Additional 30 Minutes", price: "$45", description: "Billed in 30 minute blocks", category: "Service", available: true },
        { name: "Leaking Tap Repair", price: "$149", description: "Washers/cartridge, parts extra", category: "Plumbing", available: true },
        { name: "Blocked Drain Clearing", price: "$220", description: "Includes camera inspection", category: "Plumbing", available: true },
        { name: "Hot Water System Replacement", price: "from $1,450", description: "Supply & install, electric or gas", category: "Plumbing", available: true },
        { name: "Plasterboard Patch & Paint", price: "$260", description: "Up to 1 square metre", category: "Handyman", available: true },
        { name: "Door Repair / Rehang", price: "$180", description: "Sticking, sagging or broken doors", category: "Handyman", available: true },
        { name: "After-Hours Emergency Call-out", price: "$249", description: "Nights, Sundays & public holidays", category: "Emergency", available: true },
      ],
      faqs: [
        { question: "Are you licensed and insured?", answer: "Yes, fully licensed plumber (Lic. 123456C) with $20M public liability insurance." },
        { question: "Do you give free quotes?", answer: "Yes, free quotes for jobs over $500. Send a photo and your suburb and we'll get back to you same day." },
        { question: "What areas do you service?", answer: "Sydney Inner West and Eastern Suburbs. Outside that, a $40 travel fee applies." },
        { question: "How do I pay?", answer: "Card or bank transfer on completion. We send an invoice by SMS and email." },
        { question: "Do you guarantee your work?", answer: "All labour is guaranteed for 12 months." },
      ],
    },
  },
  bakery: {
    key: "bakery",
    label: "Restaurant / Bakery",
    emoji: "🥐",
    tagline: "Neighbourhood bakery taking cake orders, catering and pickups",
    sampleQuestions: ["How much is a custom birthday cake?", "Are you open Sunday?", "Do you have gluten free options?", "I want to order 2 dozen croissants for Friday"],
    tenant: {
      name: "Rise & Shine Bakery",
      niche: "bakery and cafe",
      country: "US",
      currency: "USD",
      timezone: "America/New_York",
      businessHours: { ...weekdays("07:00", "15:00"), sat: [["08:00", "14:00"]], sun: [["08:00", "12:00"]], mon: [] },
      quietHoursStart: "21:00",
      quietHoursEnd: "08:00",
      twilioNumber: null,
      twilioAccountSid: null,
      twilioAuthToken: null,
      forwardingNumber: null,
      ringTimeoutSeconds: 20,
      metaPageId: null,
      metaPageAccessToken: null,
      instagramAccountId: null,
      ownerName: "Marco",
      ownerPhone: "+16175550199",
      ownerEmail: "orders@riseandshine.example",
      ownerWhatsapp: null,
      alertChannels: ["sms"],
      alphaSenderId: null,
      bookingLink: null,
      orderLink: "https://riseandshine.example/order",
      website: "https://riseandshine.example",
      address: "212 Elm Street, Somerville, MA",
      brandTone: "warm, cheerful and a little playful",
      customPrompt: "Custom cakes need 72 hours notice and a 50% deposit. Catering orders over $150 need 48 hours notice.",
      missedCallTemplate: "Hi from {business}! 🥐 Sorry we missed your call, we're elbow-deep in dough. How can we help? Order online: {link}",
      afterHoursTemplate: "Hi from {business}! 🥐 We're closed now but got your call. Text us your order or question and we'll get on it! {link}",
      avgOrderValue: 45,
      closeRate: 0.45,
      monthlyFee: 150,
      cooldownMinutes: 45,
      followUpHours: 3,
      dataRetentionDays: 365,
      missedCallEnabled: true,
      smsAiEnabled: true,
      messengerEnabled: true,
      instagramEnabled: true,
      commentToDmEnabled: true,
      followUpEnabled: true,
      commentKeywords: "price,how much,order,cost,available,cake,info,dm",
      commentReplyVariations: ["Hi {name}! Sent you a DM 🥐", "Check your inbox {name}! 🎂", "DM'd you the details {name} 💛"],
      isDemo: true,
      active: true,
      catalogItems: [
        { name: "Butter Croissant", price: "$4.25", description: "Baked fresh every morning", category: "Pastries", available: true },
        { name: "Croissants by the Dozen", price: "$45", description: "Order 24h ahead", category: "Catering", available: true },
        { name: "Sourdough Loaf", price: "$9", description: "48-hour ferment, sells out by noon", category: "Bread", available: true },
        { name: "Custom Birthday Cake 6\"", price: "$65", description: "Serves 8-10, 72h notice", category: "Cakes", available: true },
        { name: "Custom Birthday Cake 8\"", price: "$85", description: "Serves 12-16, 72h notice", category: "Cakes", available: true },
        { name: "Gluten-Free Brownie", price: "$4.50", description: "Made in a shared kitchen", category: "Pastries", available: true },
        { name: "Breakfast Catering Box", price: "$120", description: "Feeds 10: pastries, fruit, coffee", category: "Catering", available: true },
      ],
      faqs: [
        { question: "Do you have gluten-free or vegan options?", answer: "Yes! Gluten-free brownies and vegan banana bread daily. Note: everything is made in a shared kitchen." },
        { question: "Do you deliver?", answer: "Catering orders over $100 can be delivered within 5 miles for $10. Everything else is pickup." },
        { question: "How far ahead do I order a custom cake?", answer: "72 hours notice with a 50% deposit. Rush orders may be possible, just ask!" },
        { question: "Is there seating?", answer: "Yes, 20 seats inside and a small patio in summer." },
      ],
    },
  },
};

export const PRESET_LIST = Object.values(PRESETS);

/** Reserved fictional numbers (never routable) used as the owner phone on demo businesses. */
const DEMO_OWNER_PHONE: Record<string, string> = { GB: "+447700900000", AU: "+61491570156", US: "+16175550100", CA: "+14165550100" };

/**
 * Builds a demo tenant for a prospect: their business name, owner name and up to 3 products
 * on top of a niche preset, localised to the prospect's country (currency, timezone, quiet hours).
 */
export function prospectTenant(
  presetKey: PresetKey,
  businessName: string,
  products: Array<{ name: string; price: string }>,
  opts: { country?: string; ownerName?: string } = {},
): TenantInput {
  const base = PRESETS[presetKey].tenant;
  const country = countryProfile(opts.country ?? base.country);
  const sameCountry = country.code === base.country;
  const currency = sameCountry ? (base.currency ?? country.currency) : country.currency;
  const ownerName = (opts.ownerName ?? "").trim();
  const baseLast = base.ownerName.replace(/^(Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/i, "").split(" ").slice(-1)[0] ?? "";
  const titled = /^Dr\.?\s/i.test(base.ownerName) && baseLast ? `Dr. ${baseLast}` : null;
  const swap = (s: string) => {
    let out = s.split(base.name).join(businessName).split(base.ownerName).join(ownerName || "the team");
    if (titled) out = out.split(titled).join(ownerName || "our clinician");
    return out;
  };
  const clean = products.filter((p) => p.name.trim() && p.price.trim()).slice(0, 3);
  const ownerPhone = sameCountry ? base.ownerPhone : (DEMO_OWNER_PHONE[country.code] ?? (country.dialCode === "1" ? DEMO_OWNER_PHONE.US! : null));
  return {
    ...base,
    name: businessName,
    ownerName,
    country: country.code,
    currency,
    timezone: sameCountry ? base.timezone : country.defaultTimezone,
    quietHoursStart: sameCountry ? base.quietHoursStart : country.quietHours[0],
    quietHoursEnd: sameCountry ? base.quietHoursEnd : country.quietHours[1],
    customPrompt: swap(base.customPrompt),
    missedCallTemplate: base.missedCallTemplate ? swap(base.missedCallTemplate) : undefined,
    afterHoursTemplate: base.afterHoursTemplate ? swap(base.afterHoursTemplate) : undefined,
    ownerEmail: ownerPhone ? null : "owner@demo.example.com",
    ownerPhone,
    ownerWhatsapp: null,
    alertChannels: ownerPhone ? ["sms"] : ["email"],
    bookingLink: base.bookingLink ? "https://example.com/book" : null,
    orderLink: base.orderLink ? "https://example.com/shop" : null,
    website: null,
    alphaSenderId: null,
    isDemo: true,
    catalogItems: clean.length
      ? clean.map((p) => ({
          name: p.name.trim(),
          price: /^[\d.,]+$/.test(p.price.trim()) ? `${currencySymbol(currency)}${p.price.trim()}` : p.price.trim(),
          description: "",
          category: "",
          available: true,
        }))
      : sameCountry
        ? base.catalogItems
        : base.catalogItems.map((c) => ({ ...c, price: c.price.replace(/[$£€]/g, currencySymbol(currency)) })),
    faqs: base.faqs.map((f) => ({ question: swap(f.question), answer: sameCountry ? swap(f.answer) : swap(f.answer).replace(/[$£€]/g, currencySymbol(currency)) })),
  };
}

export function currencySymbol(currency: string): string {
  return { USD: "$", CAD: "$", AUD: "$", NZD: "$", GBP: "£", EUR: "€" }[currency] ?? "$";
}
