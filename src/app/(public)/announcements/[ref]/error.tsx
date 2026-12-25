"use client";

import { RouteError, type SegmentErrorProps } from "@/components/layout/route-error";

export default function AnnouncementDetailError(props: SegmentErrorProps) {
  return (
    <RouteError
      {...props}
      message="This announcement couldn't be loaded."
      link={{ href: "/announcements", label: "All announcements" }}
    />
  );
}
