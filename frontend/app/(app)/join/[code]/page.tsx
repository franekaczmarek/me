"use client";

import { useParams } from "next/navigation";
import { JoinHousehold } from "@/components/JoinHousehold";

export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  return <JoinHousehold code={code} />;
}
