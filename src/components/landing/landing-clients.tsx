"use client";

/** Everything interactive on the home page, shipped with the public shell (see `public-pages.ts`). */
import { FeaturedAnnouncement } from "./featured-announcement";
import { MostRequested } from "./most-requested";
import { NowNext } from "./now-next";
import { ShowsGrid } from "./shows-grid";

export { HeroTagline } from "./hero-tagline";
export { LiveStatusCard } from "@/components/stream/live-status-card";

export function LandingSections() {
  return (
    <>
      <FeaturedAnnouncement />
      <NowNext />
      <MostRequested />
      <ShowsGrid />
    </>
  );
}
