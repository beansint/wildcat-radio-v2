"use client";

import { RouteError, type SegmentErrorProps } from "@/components/layout/route-error";

export default function PublicSegmentError(props: SegmentErrorProps) {
  return (
    <RouteError
      {...props}
      link={{ href: "/", label: "Back to home" }}
    />
  );
}
