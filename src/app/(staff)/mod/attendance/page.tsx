"use client";

/**
 * /mod/attendance — 1:1 from docs/frontend-design-basis-prototype/mod/attendance.html
 *
 * Date + show filters over `GET /api/attendance`. The backend synthesizes
 * ABSENT rows (recordId: null, episodeId: null, timeIn/timeOut: null) for
 * every roster member scheduled that date with no attendance record — those
 * fields are treated as nullable throughout, rendered as an "Absent" pill,
 * and never get an edit trigger (there's nothing to PATCH).
 *
 * FE#51: search + pagination are client-side. `GET /api/attendance` (see
 * `AttendanceControllerListParams`) takes only `date`/`showId` — no `q` or
 * `page` — because a day's roster is small (one station, one day), so the
 * whole day's rows are fetched once and search/paginate happens over the
 * already-loaded array rather than round-tripping per keystroke/page.
 */
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Pencil, Undo2 } from "lucide-react";
import {
  approveAttendanceOvertime,
  getAttendanceControllerListQueryKey,
  revokeAttendanceOvertime,
  useAttendanceControllerList,
  useListShowsAdmin,
} from "@/lib/api/client";
import type { AttendanceRowDto, ShowDto } from "@/lib/api/model";
import { AttendanceRowDtoStatus } from "@/lib/api/model";
import { DataTable, type DataTableColumn } from "@/components/mod/data-table";
import { TableToolbar } from "@/components/mod/table-toolbar";
import { TablePagination } from "@/components/mod/table-pagination";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { stationDate, stationHhmm } from "@/lib/time/station";
import { lazyWhenIdle } from "@/lib/lazy-when-idle";

const AttendanceEditDialog = lazyWhenIdle(() => import("@/components/mod/attendance-edit-dialog").then((m) => m.AttendanceEditDialog));
const ReasonDialog = lazyWhenIdle(() => import("@/components/mod/reason-dialog").then((m) => m.ReasonDialog));

const ALL_SHOWS = "all";
const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;

/** Formats a station-local 'HH:MM' as a 12-hour display string, e.g. "1:00 PM". */
function formatHhmmDisplay(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** `iso` is a UTC instant — render it in station-local time, not the browser's timezone. */
function formatTime(iso: string | null): string {
  if (!iso) return "—";
  return formatHhmmDisplay(stationHhmm(iso));
}

/** `hhmm` is already station-local wall-clock time (no timezone conversion needed). */
function formatScheduled(hhmm: string | null): string {
  if (!hhmm) return "—";
  return formatHhmmDisplay(hhmm);
}

const STATUS_META: Record<AttendanceRowDtoStatus, { label: string; pillClass: string }> = {
  [AttendanceRowDtoStatus.ON_TIME]: { label: "On time", pillClass: "wc-pill-ok" },
  [AttendanceRowDtoStatus.LATE]: { label: "Late", pillClass: "wc-pill-warn" },
  [AttendanceRowDtoStatus.ABSENT]: { label: "Absent", pillClass: "wc-pill-bad" },
  // #106: overtime is measured, then explicitly approved — never assumed.
  [AttendanceRowDtoStatus.OVERTIME_PENDING]: { label: "Overtime pending", pillClass: "wc-pill-warn" },
  [AttendanceRowDtoStatus.AGREED_OVERTIME]: { label: "Agreed overtime", pillClass: "wc-pill-neutral" },
};

function statusLabel(row: AttendanceRowDto): string {
  if (row.status === AttendanceRowDtoStatus.LATE) return `Late ${row.lateMinutes}m`;
  if (row.status === AttendanceRowDtoStatus.OVERTIME_PENDING) return `Overtime pending · ${row.overtimeMinutes}m`;
  if (row.status === AttendanceRowDtoStatus.AGREED_OVERTIME) return `Agreed overtime · ${row.overtimeMinutes}m`;
  return STATUS_META[row.status].label;
}

function minutes(n: number): string {
  return n > 0 ? `${n}m` : "—";
}

export default function AttendancePage() {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => stationDate(new Date()));
  const [showId, setShowId] = useState<string>(ALL_SHOWS);
  const [editRow, setEditRow] = useState<AttendanceRowDto | null>(null);
  const [overtimeRow, setOvertimeRow] = useState<AttendanceRowDto | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const showsQuery = useListShowsAdmin<ShowDto[]>();
  const shows = showsQuery.data ?? [];

  const attendanceQuery = useAttendanceControllerList<AttendanceRowDto[]>({
    date,
    showId: showId === ALL_SHOWS ? undefined : showId,
  });
  const allRows = useMemo(() => attendanceQuery.data ?? [], [attendanceQuery.data]);

  // Debounced search — the whole day's roster is already in memory (see
  // file-header note), so this filters client-side rather than refetching.
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearch(searchInput.trim().toLowerCase());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [searchInput]);

  // A new date/show selection changes the underlying roster — start back at
  // page 1 rather than stranding the moderator on a now-out-of-range page.
  // Adjusted during render (React's documented "resetting state" pattern)
  // rather than in an Effect, so it doesn't cause an extra render pass.
  const rosterKey = `${date}::${showId}`;
  const [prevRosterKey, setPrevRosterKey] = useState(rosterKey);
  if (rosterKey !== prevRosterKey) {
    setPrevRosterKey(rosterKey);
    setPage(1);
  }

  const filteredRows = useMemo(() => {
    if (!search) return allRows;
    return allRows.filter((r) => r.displayName.toLowerCase().includes(search));
  }, [allRows, search]);

  const total = filteredRows.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function handleSaved() {
    queryClient.invalidateQueries({ queryKey: getAttendanceControllerListQueryKey() });
    setEditRow(null);
    setOvertimeRow(null);
  }

  const columns: DataTableColumn<AttendanceRowDto>[] = [
    { key: "dj", header: "DJ", cell: (r) => <span className="font-bold">{r.displayName}</span> },
    {
      key: "scheduled",
      header: "Scheduled",
      cell: (r) => <span className="tnum wc-muted">{formatScheduled(r.scheduled)}</span>,
    },
    { key: "timein", header: "Timed in", cell: (r) => <span className="tnum">{formatTime(r.timeIn)}</span> },
    { key: "timeout", header: "Timed out", cell: (r) => <span className="tnum">{formatTime(r.timeOut)}</span> },
    {
      key: "hours",
      header: "On-air hrs",
      numeric: true,
      cell: (r) => <span className="tnum">{r.onAirHours ?? 0}</span>,
    },
    {
      key: "late",
      header: "Late",
      numeric: true,
      cell: (r) => <span className="tnum" data-testid="mod-attendance-late">{minutes(r.lateMinutes)}</span>,
    },
    {
      key: "overtime",
      header: "Overtime",
      numeric: true,
      cell: (r) => <span className="tnum" data-testid="mod-attendance-overtime">{minutes(r.overtimeMinutes)}</span>,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <span className={`wc-pill ${STATUS_META[r.status].pillClass}`} data-testid="mod-attendance-status">
          {statusLabel(r)}
        </span>
      ),
    },
    { key: "note", header: "Note", cell: (r) => <span className="wc-muted">{r.note || "—"}</span> },
    {
      key: "actions",
      header: "Actions",
      cell: (r) =>
        r.recordId ? (
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="outline"
              size="sm"
              data-testid="mod-attendance-edit"
              aria-label={`Edit attendance for ${r.displayName}`}
              onClick={() => setEditRow(r)}
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              Edit
            </Button>
            {r.overtimeMinutes > 0 && (
              <Button
                variant="outline"
                size="sm"
                data-testid={r.overtimeApproved ? "mod-attendance-revoke-ot" : "mod-attendance-approve-ot"}
                aria-label={`${r.overtimeApproved ? "Revoke" : "Approve"} overtime for ${r.displayName}`}
                onClick={() => setOvertimeRow(r)}
              >
                {r.overtimeApproved ? (
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {r.overtimeApproved ? "Revoke OT" : "Approve OT"}
              </Button>
            )}
          </div>
        ) : (
          <span className="wc-muted text-sm">—</span>
        ),
    },
  ];

  return (
    <div className="p-4 md:p-7">
      <header className="mb-5">
        <h1 className="text-2xl font-extrabold">Attendance sheet</h1>
        <p className="wc-muted">
          Time-in/out vs. the schedule, on-air hours, and overtime agreements. Edits are audit-logged.
        </p>
      </header>

      <div className="flex flex-col sm:flex-row gap-2 mb-5">
        <div className="sm:w-48">
          <Label htmlFor="attendance-date">Date</Label>
          <Input
            id="attendance-date"
            type="date"
            className="tnum"
            data-testid="mod-attendance-date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="sm:w-60">
          <Label htmlFor="attendance-show">Show</Label>
          <Select value={showId} onValueChange={setShowId}>
            <SelectTrigger id="attendance-show" data-testid="mod-attendance-show">
              <SelectValue placeholder="All shows" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_SHOWS}>All shows</SelectItem>
              {shows.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="wc-card overflow-hidden">
        <DataTable
          columns={columns}
          rows={rows}
          testid="mod-attendance"
          rowKey={(r, i) => r.recordId ?? `absent-${r.rosterId}-${i}`}
          loading={attendanceQuery.isPending}
          toolbar={
            <TableToolbar
              searchValue={searchInput}
              onSearchChange={setSearchInput}
              searchPlaceholder="Search DJs…"
              searchTestId="mod-attendance-search"
              summary={<span data-testid="mod-attendance-count">{total} rows</span>}
            />
          }
          pagination={
            <TablePagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              onPrev={() => setPage((p) => Math.max(1, p - 1))}
              onNext={() => setPage((p) => Math.min(totalPages, p + 1))}
              testidPrefix="mod-attendance"
            />
          }
          emptyState={
            <div className="p-6 text-center wc-muted">
              {search ? "No DJs match your search." : "No attendance rows for this date."}
            </div>
          }
        />
      </div>

      {editRow && (
        <AttendanceEditDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditRow(null);
          }}
          row={editRow}
          date={date}
          onSaved={handleSaved}
        />
      )}

      {overtimeRow?.recordId && (
        <ReasonDialog
          open
          onOpenChange={(open) => {
            if (!open) setOvertimeRow(null);
          }}
          testid={overtimeRow.overtimeApproved ? "att-revoke-ot" : "att-approve-ot"}
          title={`${overtimeRow.overtimeApproved ? "Revoke" : "Approve"} overtime · ${overtimeRow.displayName}`}
          description={
            <>
              Ran <span className="tnum">{overtimeRow.overtimeMinutes}m</span> past the scheduled end
              {overtimeRow.scheduledEnd ? (
                <>
                  {" "}(<span className="tnum">{formatScheduled(overtimeRow.scheduledEnd)}</span>)
                </>
              ) : null}
              .{overtimeRow.overtimeApproved && overtimeRow.overtimeApprovalReason
                ? ` Approved: “${overtimeRow.overtimeApprovalReason}”.`
                : ""}
            </>
          }
          confirmLabel={overtimeRow.overtimeApproved ? "Revoke approval" : "Approve overtime"}
          reasonRequired={!overtimeRow.overtimeApproved}
          destructive={overtimeRow.overtimeApproved}
          placeholder={overtimeRow.overtimeApproved ? "Why is the approval withdrawn?" : "e.g. agreed with the station manager"}
          onConfirm={(reason) =>
            overtimeRow.overtimeApproved
              ? revokeAttendanceOvertime(overtimeRow.recordId!, { body: JSON.stringify(reason ? { reason } : {}) })
              : approveAttendanceOvertime(overtimeRow.recordId!, { body: JSON.stringify({ reason }) })
          }
          onDone={async () => {
            await queryClient.invalidateQueries({ queryKey: getAttendanceControllerListQueryKey() });
            setOvertimeRow(null);
          }}
        />
      )}
    </div>
  );
}
