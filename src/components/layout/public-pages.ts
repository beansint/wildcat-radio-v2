"use client";

/**
 * The public shell together with the client half of every page rendered per
 * request. Next prefetches a static page's code along with it, but for these it
 * finds the code only once the response has arrived: a second round trip on
 * every first visit. Shipping them with the shell (a few KB) removes it.
 * Pages must import them from here, or they end up in a chunk of their own again.
 * The error boundaries are listed for the same reason: Next loads them with the page.
 */
export { PublicShell } from "./public-shell";
export { HeroTagline, LandingSections, LiveStatusCard } from "@/components/landing/landing-clients";
export { AnnouncementsClient } from "@/app/(public)/announcements/announcements-client";
export { AnnouncementDetailClient } from "@/app/(public)/announcements/[ref]/announcement-detail-client";
export { DjsClient } from "@/app/(public)/djs/djs-client";
export { DjProfileClient } from "@/app/(public)/djs/[id]/dj-profile-client";
export { ShowDetailClient } from "@/app/(public)/shows/[slug]/show-detail-client";
export { default as AnnouncementError } from "@/app/(public)/announcements/[ref]/error";
export { default as DjError } from "@/app/(public)/djs/[id]/error";
export { default as ShowError } from "@/app/(public)/shows/[slug]/error";
