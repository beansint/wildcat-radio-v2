"use client";

import { RouteError, type SegmentErrorProps } from "@/components/layout/route-error";

export default function StudioSegmentError(props: SegmentErrorProps) {
  return (
    <RouteError
      {...props}
      className="wc-container py-16"
      cardClassName="max-w-md mx-auto"
      message="The booth console hit an unexpected error."
      hint="Your broadcast connection may have dropped. Try reloading the console below."
      retryLabel="Reload console"
    />
  );
}
