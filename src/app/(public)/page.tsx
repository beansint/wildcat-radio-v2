import Image from "next/image";
import {
  getAnnouncementsPublicControllerListQueryKey,
  getChartsPublicControllerGetCurrentQueryKey,
  getGetTodayScheduleQueryKey,
  getGetWeeklyScheduleQueryKey,
  getListSettingsQueryKey,
  getListShowsPublicQueryKey,
} from "@/lib/api/client";
import { requestTime, Seeded } from "@/lib/server-seed";
import { BrandPattern } from "@/components/brand/brand-pattern";
import { HeroTagline, LiveStatusCard, LandingSections } from "@/components/layout/public-pages";

// Per request, never from a shared cache: a withdrawn announcement must disappear
// at once. The other sections reuse an earlier answer (refreshed after a minute) until the browser reloads them.
export default async function LandingPage() {
  const now = await requestTime();
  return (
    <Seeded
      now={now}
      queries={[
        { queryKey: getAnnouncementsPublicControllerListQueryKey({ pageSize: 20 }), revalidate: false },
        { queryKey: getGetTodayScheduleQueryKey(), revalidate: false },
        { queryKey: getGetWeeklyScheduleQueryKey(), revalidate: 60 },
        { queryKey: getListSettingsQueryKey(), revalidate: 60 },
        { queryKey: getChartsPublicControllerGetCurrentQueryKey(), revalidate: 60 },
        { queryKey: getListShowsPublicQueryKey(), revalidate: 60 },
      ]}
    >
      <main className="pb-28">
        {/* ====== HERO ====== */}
        <section className="wc-grad-maroon text-white relative overflow-hidden">
          {/* Brand texture overlay — repeating wildcat wordmark (inline SVG brick) */}
          <BrandPattern className="absolute inset-0" />

          <div className="wc-container relative py-8 md:py-14">
            <div className="grid md:grid-cols-2 gap-8 items-center">
              {/* Left: wordmark + copy */}
              <div>
                {/* Visually-hidden page heading - the wordmark below is an image */}
                <h1 className="sr-only">Wildcat Radio - CIT-U Campus Radio</h1>
                <Image
                  src="/brand/logo-wordmark-lockup.png"
                  alt="Wildcat Radio"
                  width={280}
                  height={112}
                  className="h-20 md:h-28 w-auto mb-5 drop-shadow"
                  style={{ width: "auto", height: "auto" }}
                  priority
                />
                <HeroTagline />
              </div>

              {/* Right: live status card */}
              <LiveStatusCard />
            </div>
          </div>
        </section>

        {/* Featured announcement, now & next, most requested, shows */}
        <LandingSections />
      </main>
    </Seeded>
  );
}
