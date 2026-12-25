"use client";

import { RouteError, type SegmentErrorProps } from "@/components/layout/route-error";

export default function DjProfileError(props: SegmentErrorProps) {
  return (
    <RouteError
      {...props}
      message="This DJ profile couldn't be loaded."
      link={{ href: "/", label: "Back to home" }}
    />
  );
}
