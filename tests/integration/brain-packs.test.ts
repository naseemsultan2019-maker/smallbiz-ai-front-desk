import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { importSeed, quietWindowFromSeed, seedToTenantInput } from "@/lib/brain-packs/import";

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL("../fixtures/brain-pack-uk-dental.seed.json", import.meta.url)), "utf8")) as Record<string, unknown>;

describe("brain-pack import", () => {
  it("inverts a seed's sending window into our quiet hours", () => {
    expect(quietWindowFromSeed("08:00", "21:00")).toEqual({ quietHoursStart: "21:00", quietHoursEnd: "08:00" });
    expect(quietWindowFromSeed("21:00", "08:00")).toEqual({ quietHoursStart: "21:00", quietHoursEnd: "08:00" });
    expect(quietWindowFromSeed("bad", "08:00")).toEqual({});
  });

  it("maps the UK dental pack onto a valid tenant", () => {
    const input = seedToTenantInput(fixture, { demo: true });
    expect(input.country).toBe("GB");
    expect(input.currency).toBe("GBP");
    expect(input.timezone).toBe("Europe/London");
    expect(input.quietHoursStart).toBe("20:00");
    expect(input.quietHoursEnd).toBe("08:00");
    expect(Object.keys(input.businessHours)).not.toContain("holidays");
    expect(input.catalogItems.length).toBeGreaterThan(10);
    expect(input.catalogItems[0]!.price).toContain("£");
    expect(input.bookingLink).toMatch(/^https:\/\//);
    expect(input.alertChannels).toEqual(["email"]);
    expect(input.isDemo).toBe(true);
  });

  it("refuses a live import without an owner contact", () => {
    expect(() => seedToTenantInput(fixture, { demo: false })).toThrow(/owner-phone|owner-email/);
    expect(seedToTenantInput(fixture, { demo: false, ownerPhone: "07700 900321" }).alertChannels).toEqual(["sms"]);
  });

  it("is idempotent and updates in place with replace", async () => {
    const first = await importSeed(fixture, { demo: true, replace: false });
    expect(first.action).toBe("created");
    expect(first.slug).toBe("pack-dental-medspa-uk");
    const again = await importSeed(fixture, { demo: true, replace: false });
    expect(again.action).toBe("skipped");
    const replaced = await importSeed(fixture, { demo: true, replace: true });
    expect(replaced.action).toBe("updated");
    expect(replaced.tenantId).toBe(first.tenantId);
    const items = await prisma.catalogItem.count({ where: { tenantId: first.tenantId } });
    expect(items).toBe((fixture.catalogItems as unknown[]).length);
  });
});

describe("brain-pack import (current seed format)", () => {
  it("prefers the explicit send window and leaves a correct quiet window alone", () => {
    const current = { ...fixture, quietHoursStart: "20:00", quietHoursEnd: "08:00", sendWindowStart: "08:30", sendWindowEnd: "20:30", locale: "UK" };
    const input = seedToTenantInput(current, { demo: true });
    expect(input.quietHoursStart).toBe("20:30");
    expect(input.quietHoursEnd).toBe("08:30");
    const noWindow = seedToTenantInput({ ...fixture, quietHoursStart: "21:00", quietHoursEnd: "08:00" }, { demo: true });
    expect(noWindow.quietHoursStart).toBe("21:00");
    expect(noWindow.quietHoursEnd).toBe("08:00");
  });
});
