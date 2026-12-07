import type { Metadata } from "next";
import { DemoSimulator } from "./demo-simulator";

export const metadata: Metadata = {
  title: "Live Demo — AI Front Desk for Small Businesses",
  description: "See missed-call text-back, AI SMS and Messenger replies, and instant owner alerts in action.",
};

export const dynamic = "force-dynamic";

export default function DemoPage() {
  return <DemoSimulator />;
}
