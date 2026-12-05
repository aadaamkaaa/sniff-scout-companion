import { z } from "zod";

const short = z.string().max(500).nullable().optional();
const device = z.object({
  id: z.string().max(200), name: short, ip: short, mac: short, role: short,
  vendor: short, vendorEvidence: short, evidence: short, scope: short,
  firstSeen: z.number().optional(), lastSeen: z.number(),
  addresses: z.array(z.object({ ip: z.string().max(60), scope: z.string().max(200), lastSeen: z.number() })).max(20).optional(),
});
export const NetworkSummaryZ = z.object({
  updatedAt: z.number().nullable(), currentPlace: short,
  places: z.array(z.object({ id: z.string().max(200), label: z.string().max(120), named: z.boolean(), count: z.number() })).max(200),
  devices: z.array(device).max(150),
  edges: z.array(z.object({ id: z.string().max(600), from: z.string().max(200), to: z.string().max(200), kind: z.string().max(30), evidence: z.string().max(500), lastSeen: z.number() })).max(100),
});
export type NetworkSummary = z.infer<typeof NetworkSummaryZ>;