"use client";

import type { ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import PlatformShellContent, { usePlatformNavigation } from "./PlatformShellContent";

export { usePlatformNavigation };

export default function PlatformShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  return <PlatformShellContent pathname={pathname} navigate={(path) => router.push(path)}>{children}</PlatformShellContent>;
}
