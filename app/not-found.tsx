import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";
import { Gate } from "@/components/shell";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <Gate
      icon={<SearchX className="size-6" />}
      title="Page not found"
      action={<Link href="/" className="btn btn-primary mt-6"><ArrowLeft /> Back to dashboard</Link>}
    >
      <p>This page moved, or never existed. Check the link, or head back to your dashboard.</p>
    </Gate>
  );
}
