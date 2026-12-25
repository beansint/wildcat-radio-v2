"use client";

import { RouteError, type SegmentErrorProps } from "@/components/layout/route-error";

export default function ShowDetailError(props: SegmentErrorProps) {
  return (
    <RouteError
      {...props}
      message="This show couldn't be loaded."
      link={{ href: "/shows", label: "All shows" }}
    />
  );
}
