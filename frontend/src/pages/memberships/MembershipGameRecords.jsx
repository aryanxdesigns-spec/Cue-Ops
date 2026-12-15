import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail } from "@/lib/api";
import PageState from "@/components/states/PageState";
import PageSkeleton from "@/components/states/PageSkeleton";
import { useTranslation } from "react-i18next";

export default function MembershipGameRecords() {
  const { t } = useTranslation();
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [gameFilter, setGameFilter] = useState("all");
  const [packageFilter, setPackageFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await api.get("/membership-admin/game-records");
      setRows(Array.isArray(response.data) ? response.data : []);
    } catch (e) {
      const message =
        formatApiErrorDetail(e.response?.data?.detail) ||
        "Could not load membership game records.";
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const gameOptions = useMemo(
    () => [...new Set(rows.map((row) => row.game_type).filter(Boolean))].sort(),
    [rows]
  );

  const packageOptions = useMemo(
    () =>
      [...new Set(rows.map((row) => row.plan).filter(Boolean))].sort((a, b) =>
        String(a).localeCompare(String(b), undefined, {
          numeric: true,
          sensitivity: "base",
        })
      ),
    [rows]
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();

    return rows.filter((row) => {
      const matchesSearch =
        `${row.member_name || ""} ${row.member_id || ""} ${row.game_name || row.game_type || ""} ${row.table_number || ""} ${row.plan || ""}`
          .toLowerCase()
          .includes(query);

      const matchesGame =
        gameFilter === "all" || String(row.game_type || "") === gameFilter;

      const matchesPackage =
        packageFilter === "all" || String(row.plan || "") === packageFilter;

      return matchesSearch && matchesGame && matchesPackage;
    });
  }, [rows, search, gameFilter, packageFilter]);

  if (loading && !rows.length) return <PageSkeleton />;
  if (loadError && !rows.length) {
    return (
      <PageState
        type="error"
        title={t("membership.gameRecordsUnavailable")}
        description={loadError}
        onRetry={load}
      />
    );
  }

  const columns = [
    { label: "Date", width: "10%" },
    { label: "Member", width: "14%" },
    { label: "Member ID", width: "12%" },
    { label: "Package", width: "12%" },
    { label: "Game", width: "10%" },
    { label: "Table", width: "8%" },
    { label: "Start", width: "11%" },
    { label: "End", width: "11%" },
    { label: "Duration", width: "10%" },
    { label: "Status", width: "12%" },
  ];

  return (
    <div className="cueops-page w-full min-w-0 space-y-6">
      {/* Page Header */}
      <div>
        <p className="text-xs uppercase tracking-[.25em] text-green-500 font-bold mb-2">
          Usage History
        </p>

        <h2 className="text-3xl font-bold tracking-tight">{t("membership.gameRecords")}</h2>

        <p className="text-theme-muted mt-2 text-sm">
          Membership sessions and table-play history.
        </p>
      </div>

      {/* Search and filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_190px_190px] gap-3 w-full min-w-0">
        <div className="relative min-w-0 sm:col-span-2 xl:col-span-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-theme-subtle pointer-events-none" />

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("membership.searchGameRecords")}
            className="!w-full !h-11 !pl-10 !pr-4 !bg-theme-input !border !border-theme !rounded-lg !text-sm !text-theme-primary placeholder:!text-theme-subtle outline-none focus:!border-green-700 focus:!ring-1 focus:!ring-green-700/30 transition-colors"
          />
        </div>

        <select
          value={gameFilter}
          onChange={(e) => setGameFilter(e.target.value)}
          aria-label="Filter by game"
          className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-sm text-theme-secondary outline-none focus:border-green-700 focus:ring-1 focus:ring-green-700/30"
        >
          <option value="all">{t("membership.allGames")}</option>
          {gameOptions.map((game) => (
            <option key={game} value={game}>
              {game === "ps5" ? "PS5" : game.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase())}
            </option>
          ))}
        </select>

        <select
          value={packageFilter}
          onChange={(e) => setPackageFilter(e.target.value)}
          aria-label="Filter by package"
          className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-sm text-theme-secondary outline-none focus:border-green-700 focus:ring-1 focus:ring-green-700/30"
        >
          <option value="all">{t("membership.allPackages")}</option>
          {packageOptions.map((plan) => (
            <option key={plan} value={String(plan)}>
              {plan}
            </option>
          ))}
        </select>
      </div>

      {/* Records Table */}
      <div className="w-full min-w-0 overflow-hidden rounded-xl border border-theme bg-theme-sidebar">
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[1050px] table-fixed text-sm">
            <colgroup>
              {columns.map((col) => (
                <col key={col.label} style={{ width: col.width }} />
              ))}
            </colgroup>

            <thead className="bg-[#171717]">
              <tr>
                {columns.map((col) => (
                  <th
                    key={col.label}
                    className="px-3.5 py-4 text-left text-xs font-semibold text-theme-muted whitespace-nowrap border-b border-theme"
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {filtered.map((r) => (
                <tr
                  key={r.id}
                  className="border-b border-[#202020] last:border-0 hover:bg-[#151515] transition-colors"
                >
                  <td className="px-3.5 py-4 text-theme-muted whitespace-nowrap">
                    {r.start_time
                      ? new Date(r.start_time).toLocaleDateString("en-IN")
                      : "—"}
                  </td>

                  <td className="px-3.5 py-4 font-medium text-theme-secondary truncate">
                    {r.member_name || "—"}
                  </td>

                  <td className="px-3.5 py-4 font-mono text-xs text-theme-muted truncate">
                    {r.member_id || "—"}
                  </td>

                  <td className="px-3.5 py-4 text-theme-secondary truncate">
                    {r.plan || "—"}
                  </td>

                  <td className="px-3.5 py-4 text-theme-secondary whitespace-nowrap">
                    {r.game_name || (r.game_type === "ps5" ? "PS5" : (r.game_type || "").replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase())) || "—"}
                  </td>

                  <td className="px-3.5 py-4 text-theme-secondary whitespace-nowrap">
                    {r.table_number || "—"}
                  </td>

                  <td className="px-3.5 py-4 text-theme-muted whitespace-nowrap">
                    {r.start_time
                      ? new Date(r.start_time).toLocaleTimeString("en-IN")
                      : "—"}
                  </td>

                  <td className="px-3.5 py-4 text-theme-muted whitespace-nowrap">
                    {r.end_time
                      ? new Date(r.end_time).toLocaleTimeString("en-IN")
                      : "Active"}
                  </td>

                  <td className="px-3.5 py-4 text-theme-secondary whitespace-nowrap">
                    {r.duration_minutes || 0} min
                  </td>

                  <td className="px-3.5 py-4 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${
                        r.status === "active"
                          ? "bg-green-500/10 text-green-400"
                          : "bg-gray-500/10 text-theme-muted"
                      }`}
                    >
                      {r.status || "—"}
                    </span>

                    {r.membership_exhausted && (
                      <span className="block text-[10px] text-orange-400 mt-1">
                        Limit reached
                      </span>
                    )}
                  </td>
                </tr>
              ))}

              {!filtered.length && (
                <tr>
                  <td
                    colSpan={10}
                    className="px-4 py-12 text-center text-sm text-theme-subtle"
                  >
                    {search || gameFilter !== "all" || packageFilter !== "all"
                      ? "No matching membership game records found."
                      : "No membership game records found."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Table Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-theme bg-theme-input">
          <p className="text-xs text-theme-subtle">
            Showing {filtered.length} of {rows.length} records
          </p>

          <p className="text-xs text-theme-subtle">{t("membership.gameRecords")}</p>
        </div>
      </div>
    </div>
  );
}
