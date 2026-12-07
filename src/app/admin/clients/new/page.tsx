import { ClientForm, EMPTY_CLIENT } from "@/components/client-form";

export default function NewClientPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Add a client</h1>
        <p className="text-sm text-slate-500">Name, hours, paste their price list, connect numbers. About 3 minutes.</p>
      </div>
      <ClientForm initial={EMPTY_CLIENT} />
    </div>
  );
}
