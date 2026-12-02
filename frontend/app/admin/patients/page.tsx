"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { EmptyState, PageHeader } from "@/components/ui/empty-state";
import {
  archiveAdminPatient,
  bulkArchiveAdminPatients,
  bulkRestoreAdminPatients,
  deleteAdminPatient,
  exportAdminPatientsCsv,
  formatAppointmentDate,
  formatAppointmentTime,
  getAdminPatient,
  getAdminPatients,
  getDentists,
  restoreAdminPatient,
  updateAdminPatient,
  type AdminPatientDetails,
  type AdminPatientListItem,
  type Dentist,
} from "@/lib/appointments";

type PatientSort = NonNullable<Parameters<typeof getAdminPatients>[0]["sort"]>;
type PatientOrder = NonNullable<Parameters<typeof getAdminPatients>[0]["order"]>;
type PatientTab = "all" | "active" | "inactive" | "archived";
type PatientDraft = {
  fullName: string;
  birthDate: string;
  sex: "" | "female" | "male" | "other";
  phone: string;
  email: string;
  address: string;
  emergencyContact: string;
};
type ArchiveRequest =
  | { kind: "patient"; patient: AdminPatientListItem }
  | { kind: "bulk"; patientIds: number[] };

const pageSize = 20;
const sortableColumns: Array<{ key: PatientSort; label: string }> = [
  { key: "patientName", label: "Patient Name" },
  { key: "patientId", label: "Patient ID" },
  { key: "age", label: "Age" },
  { key: "lastVisit", label: "Last Visit" },
  { key: "nextAppointment", label: "Next Appointment" },
];

function formatShortAppointmentDate(date: string) {
  return formatAppointmentDate(date, {
    weekday: undefined,
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function AdminPatientsPage() {
  const [patients, setPatients] = useState<AdminPatientListItem[]>([]);
  const [dentists, setDentists] = useState<Dentist[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [tab, setTab] = useState<PatientTab>("all");
  const [dentistId, setDentistId] = useState("");
  const [lastVisitFrom, setLastVisitFrom] = useState("");
  const [lastVisitTo, setLastVisitTo] = useState("");
  const [hasUpcomingAppointment, setHasUpcomingAppointment] = useState<"" | "yes" | "no">("");
  const [sort, setSort] = useState<PatientSort>("patientName");
  const [order, setOrder] = useState<PatientOrder>("asc");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [dentistError, setDentistError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [loadedRequestKey, setLoadedRequestKey] = useState("");
  const [requestError, setRequestError] = useState<{ key: string; message: string } | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [rowActionPatient, setRowActionPatient] = useState<AdminPatientListItem | null>(null);
  const [archiveRequest, setArchiveRequest] = useState<ArchiveRequest | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminPatientListItem | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [detailsMode, setDetailsMode] = useState<"view" | "edit">("view");
  const [details, setDetails] = useState<AdminPatientDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [detailsBusy, setDetailsBusy] = useState(false);
  const rowActionDialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<PatientDraft>({
    fullName: "",
    birthDate: "",
    sex: "",
    phone: "",
    email: "",
    address: "",
    emergencyContact: "",
  });

  const query = useMemo(() => ({
    q: debouncedSearch || undefined,
    status: tab,
    dentistId: dentistId ? Number(dentistId) : undefined,
    lastVisitFrom: lastVisitFrom || undefined,
    lastVisitTo: lastVisitTo || undefined,
    hasUpcomingAppointment: hasUpcomingAppointment || undefined,
    sort,
    order,
    page,
    pageSize,
  }), [
    debouncedSearch,
    tab,
    dentistId,
    lastVisitFrom,
    lastVisitTo,
    hasUpcomingAppointment,
    sort,
    order,
    page,
  ]);
  const requestKey = `${JSON.stringify(query)}:${reloadKey}`;
  const loading = loadedRequestKey !== requestKey && requestError?.key !== requestKey;
  const error = requestError?.key === requestKey ? requestError.message : "";
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    getDentists(true)
      .then(({ items }) => {
        if (active) setDentists(items);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setDentistError(requestError instanceof Error ? requestError.message : "Could not load dentists.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getAdminPatients(query)
      .then((result) => {
        if (!active) return;
        setPatients(result.items);
        setTotal(result.total);
        setLoadedRequestKey(requestKey);
        setRequestError(null);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setRequestError({
            key: requestKey,
            message: requestError instanceof Error ? requestError.message : "Could not load patients.",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [query, requestKey]);

  function changeSort(nextSort: PatientSort) {
    if (sort === nextSort) setOrder((current) => current === "asc" ? "desc" : "asc");
    else {
      setSort(nextSort);
      setOrder("asc");
    }
    setPage(1);
  }

  function togglePatient(id: number) {
    if (!selectedIds.includes(id) && selectedIds.length >= 100) {
      setActionError("Select up to 100 patients at a time.");
      return;
    }
    setActionError("");
    setSelectedIds((current) => current.includes(id)
      ? current.filter((selectedId) => selectedId !== id)
      : [...current, id]);
  }

  function togglePageSelection() {
    const pageIds = patients.map((patient) => patient.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
    if (!allSelected && new Set([...selectedIds, ...pageIds]).size > 100) {
      setActionError("Select up to 100 patients at a time.");
      return;
    }
    setActionError("");
    setSelectedIds((current) => allSelected
      ? current.filter((id) => !pageIds.includes(id))
      : [...new Set([...current, ...pageIds])]);
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const allPageSelected = patients.length > 0 && patients.every((patient) => selectedIds.includes(patient.id));
  const deletePatientId = deleteTarget ? deleteTarget.patientId ?? String(deleteTarget.id) : "";

  useEffect(() => {
    if (rowActionPatient && rowActionDialogRef.current && !rowActionDialogRef.current.open) {
      rowActionDialogRef.current.showModal();
    }
  }, [rowActionPatient]);

  function closeRowActions() {
    if (rowActionDialogRef.current?.open) rowActionDialogRef.current.close();
    setRowActionPatient(null);
  }

  function showActionError(requestError: unknown, fallback: string) {
    setActionError(requestError instanceof Error ? requestError.message : fallback);
  }

  async function restorePatient(patientId: number) {
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      await restoreAdminPatient(patientId);
      setSelectedIds((current) => current.filter((id) => id !== patientId));
      setReloadKey((current) => current + 1);
      setActionNotice("Patient restored.");
    } catch (requestError) {
      showActionError(requestError, "Could not restore this patient.");
    } finally {
      setActionBusy(false);
    }
  }

  async function confirmArchive() {
    if (!archiveRequest) return;
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      if (archiveRequest.kind === "patient") {
        await archiveAdminPatient(archiveRequest.patient.id);
      } else {
        await bulkArchiveAdminPatients(archiveRequest.patientIds);
      }
      setSelectedIds([]);
      setArchiveRequest(null);
      setReloadKey((current) => current + 1);
      setActionNotice("Patient list updated.");
    } catch (requestError) {
      showActionError(requestError, "Could not archive the selected patients.");
    } finally {
      setActionBusy(false);
    }
  }

  async function restoreSelected() {
    if (!selectedIds.length) return;
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      await bulkRestoreAdminPatients(selectedIds);
      setSelectedIds([]);
      setReloadKey((current) => current + 1);
      setActionNotice("Selected patients restored.");
    } catch (requestError) {
      showActionError(requestError, "Could not restore the selected patients.");
    } finally {
      setActionBusy(false);
    }
  }

  async function exportSelected() {
    if (!selectedIds.length) return;
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      const blob = await exportAdminPatientsCsv(selectedIds);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "smartcare-patients-selected.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionNotice("Selected patients exported.");
    } catch (requestError) {
      showActionError(requestError, "Could not export the selected patients.");
    } finally {
      setActionBusy(false);
    }
  }

  async function openDetails(patientId: number, mode: "view" | "edit") {
    setDetailsMode(mode);
    setDetails(null);
    setDetailsError("");
    setDetailsLoading(true);
    try {
      const patient = await getAdminPatient(patientId);
      setDetails(patient);
      setDraft({
        fullName: patient.fullName,
        birthDate: patient.birthDate ?? "",
        sex: patient.sex ?? "",
        phone: patient.phone ?? "",
        email: patient.email ?? "",
        address: patient.address ?? "",
        emergencyContact: patient.emergencyContact ?? "",
      });
    } catch (requestError) {
      setDetailsError(requestError instanceof Error ? requestError.message : "Could not load patient details.");
    } finally {
      setDetailsLoading(false);
    }
  }

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details) return;
    setDetailsBusy(true);
    setDetailsError("");
    try {
      const updated = await updateAdminPatient(details.id, {
        fullName: draft.fullName,
        birthDate: draft.birthDate || null,
        sex: draft.sex || null,
        phone: draft.phone.trim() || null,
        email: draft.email.trim() || null,
        address: draft.address.trim() || null,
        emergencyContact: draft.emergencyContact.trim() || null,
      });
      setDetails(updated);
      setDetailsMode("view");
      setReloadKey((current) => current + 1);
      setActionNotice("Patient details updated.");
    } catch (requestError) {
      setDetailsError(requestError instanceof Error ? requestError.message : "Could not update patient details.");
    } finally {
      setDetailsBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setActionBusy(true);
    setDeleteError("");
    try {
      await deleteAdminPatient(deleteTarget.id);
      setDeleteTarget(null);
      setDeleteConfirmation("");
      setSelectedIds((current) => current.filter((id) => id !== deleteTarget.id));
      setReloadKey((current) => current + 1);
      setActionNotice("Patient permanently deleted.");
    } catch (requestError) {
      setDeleteError(requestError instanceof Error ? requestError.message : "Could not permanently delete this patient.");
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      <PageHeader
        kicker="Clinical Navigation"
        title="Patients"
        description="Search and review patient demographics and appointment history."
      />

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Patient status">
        {(["all", "active", "inactive", "archived"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => {
              setSelectedIds([]);
              setTab(value);
              setPage(1);
            }}
            className={`rounded-btn px-4 py-2 text-[13px] font-semibold capitalize ${
              tab === value ? "bg-primary text-white" : "bg-white text-slate shadow-card hover:bg-tint-2"
            }`}
          >
            {value}
          </button>
        ))}
      </div>

      <section className="rounded-card border border-divider bg-white p-4 shadow-card sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <label className="sm:col-span-2 xl:col-span-1">
            <span className="mb-1 block text-xs font-semibold text-slate">Search patients</span>
            <input
              type="search"
              value={search}
              onChange={(event) => {
                setSelectedIds([]);
                setSearch(event.target.value);
              }}
              placeholder="Name, ID, phone or email"
              className="w-full rounded-btn border border-divider bg-white px-3 py-2 text-sm text-heading outline-none focus:border-primary"
            />
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-slate">Assigned dentist</span>
            <select
              value={dentistId}
              onChange={(event) => {
                setSelectedIds([]);
                setDentistId(event.target.value);
                setPage(1);
              }}
              className="w-full rounded-btn border border-divider bg-white px-3 py-2 text-sm text-heading"
              disabled={Boolean(dentistError)}
            >
              <option value="">All dentists</option>
              {dentists.map((dentist) => (
                <option key={dentist.id} value={dentist.id}>{dentist.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-slate">Last visit from</span>
            <input
              type="date"
              value={lastVisitFrom}
              max={lastVisitTo || undefined}
              onChange={(event) => {
                setSelectedIds([]);
                setLastVisitFrom(event.target.value);
                setPage(1);
              }}
              className="w-full rounded-btn border border-divider bg-white px-3 py-2 text-sm text-heading"
            />
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-slate">Last visit to</span>
            <input
              type="date"
              value={lastVisitTo}
              min={lastVisitFrom || undefined}
              onChange={(event) => {
                setSelectedIds([]);
                setLastVisitTo(event.target.value);
                setPage(1);
              }}
              className="w-full rounded-btn border border-divider bg-white px-3 py-2 text-sm text-heading"
            />
          </label>
          <label>
            <span className="mb-1 block text-xs font-semibold text-slate">Upcoming appointment</span>
            <select
              value={hasUpcomingAppointment}
              onChange={(event) => {
                setSelectedIds([]);
                setHasUpcomingAppointment(event.target.value as "" | "yes" | "no");
                setPage(1);
              }}
              className="w-full rounded-btn border border-divider bg-white px-3 py-2 text-sm text-heading"
            >
              <option value="">Any</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
        </div>
        {dentistError ? <p className="mt-2 text-xs text-danger">{dentistError}</p> : null}
      </section>

      {actionError ? <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-4 py-3 text-[13px] text-danger">{actionError}</p> : null}
      {actionNotice ? <p role="status" className="mt-4 rounded-lg bg-success/10 px-4 py-3 text-[13px] text-success">{actionNotice}</p> : null}
      {selectedIds.length ? (
        <section className="mt-4 flex flex-col gap-3 rounded-card border border-border bg-white p-3 shadow-card sm:flex-row sm:items-center sm:justify-between">
          <span className="text-sm font-semibold text-heading">{selectedIds.length} selected</span>
          <div className="flex flex-wrap gap-2">
            {tab === "archived" ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void restoreSelected()}
                className="rounded-btn bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {actionBusy ? "Working…" : "Restore selected"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setArchiveRequest({ kind: "bulk", patientIds: selectedIds })}
                  className="rounded-btn border border-border px-4 py-2 text-xs font-semibold text-heading hover:bg-page disabled:opacity-60"
                >
                  Archive selected
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void exportSelected()}
                  className="rounded-btn bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {actionBusy ? "Working…" : "Export selected"}
                </button>
              </>
            )}
          </div>
        </section>
      ) : null}

      <section className="mt-5 overflow-hidden rounded-card border border-divider bg-white shadow-card" aria-busy={loading}>
        {error ? (
          <div className="p-6 text-center">
            <p className="text-sm text-danger">{error}</p>
            <button
              type="button"
              onClick={() => setReloadKey((current) => current + 1)}
              className="mt-3 rounded-btn border border-divider px-3 py-2 text-sm font-semibold text-heading hover:bg-page"
            >
              Retry
            </button>
          </div>
        ) : loading ? (
          <div className="space-y-3 p-5" role="status" aria-label="Loading patients">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="h-10 animate-pulse rounded-lg bg-page" />
            ))}
          </div>
        ) : patients.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No patients found"
              description="Try adjusting your search or filters."
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] border-separate border-spacing-0 text-left text-sm">
                <thead className="bg-page text-xs font-semibold text-slate">
                  <tr>
                    <th className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select patients on this page"
                        checked={allPageSelected}
                        onChange={togglePageSelection}
                      />
                    </th>
                    {[
                      ["patientName", "Patient Name"],
                      ["patientId", "Patient ID"],
                      ["gender", "Gender"],
                      ["age", "Age"],
                      ["contact", "Contact"],
                      ["lastVisit", "Last Visit"],
                      ["lastService", "Last Service"],
                      ["nextAppointment", "Next Appointment"],
                      ["status", "Status"],
                      ["actions", "Actions"],
                    ].map(([key, label]) => {
                      const sortable = sortableColumns.find((column) => column.key === key);
                      return (
                        <th
                          key={key}
                          className={`px-3 py-3 ${key === "actions" ? "sticky right-0 z-20 bg-page" : key === "patientName" || key === "nextAppointment" ? "whitespace-normal" : "whitespace-nowrap"}`}
                          aria-sort={sortable
                            ? sort === sortable.key
                              ? order === "asc" ? "ascending" : "descending"
                              : "none"
                            : undefined}
                        >
                          {sortable ? (
                            <button
                              type="button"
                              onClick={() => changeSort(sortable.key)}
                              className="font-semibold hover:text-primary"
                            >
                              {label}{sort === sortable.key ? (order === "asc" ? " ↑" : " ↓") : ""}
                            </button>
                          ) : label}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {patients.map((patient) => (
                    <tr key={patient.id} className="hover:bg-page/60">
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${patient.patientName}`}
                          checked={selectedIds.includes(patient.id)}
                          onChange={() => togglePatient(patient.id)}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tint-2 text-xs font-bold text-primary">
                            {patient.patientName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
                          </span>
                          <span className="max-w-[13rem] whitespace-normal break-words font-semibold text-heading">{patient.patientName}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate">{patient.patientId ?? "—"}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate">{patient.gender ? patient.gender[0].toUpperCase() + patient.gender.slice(1) : "—"}</td>
                      <td className="px-3 py-3 text-slate">{patient.age ?? "—"}</td>
                      <td className="px-3 py-3 text-slate">
                        <div>{patient.contactNumber ?? "—"}</div>
                        {patient.email ? <div className="max-w-[180px] truncate text-xs text-muted">{patient.email}</div> : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate">
                        {patient.lastVisit ? formatShortAppointmentDate(patient.lastVisit) : "—"}
                      </td>
                      <td className="px-3 py-3 text-slate">{patient.lastService ?? "—"}</td>
                      <td className="max-w-[10rem] whitespace-normal px-3 py-3 text-slate">
                        {patient.nextAppointment
                          ? `${formatShortAppointmentDate(patient.nextAppointment.date)} · ${formatAppointmentTime(patient.nextAppointment.time)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`rounded-pill px-2 py-1 text-[11px] font-semibold ${tab !== "archived" && patient.status === "active" ? "bg-success/10 text-success" : "bg-page text-muted"}`}>
                          {tab === "archived" ? "Archived" : patient.status === "active" ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="sticky right-0 z-10 bg-white px-3 py-3">
                        <button
                          type="button"
                          aria-label={`Actions for ${patient.patientName}`}
                          onClick={() => setRowActionPatient(patient)}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-lg font-bold text-slate hover:bg-page focus:outline-none focus:ring-2 focus:ring-primary"
                        >
                          ⋯
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-col gap-3 border-t border-divider px-4 py-3 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
              <span>
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} patients
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  className="rounded-btn border border-divider px-3 py-1.5 font-semibold text-heading disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Previous
                </button>
                <span>Page {page} of {pageCount}</span>
                <button
                  type="button"
                  disabled={page >= pageCount}
                  onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
                  className="rounded-btn border border-divider px-3 py-1.5 font-semibold text-heading disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      <dialog
        ref={rowActionDialogRef}
        aria-labelledby="patient-row-actions-title"
        onCancel={(event) => {
          event.preventDefault();
          closeRowActions();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeRowActions();
        }}
        className="fixed inset-0 m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-card border border-divider bg-white p-0 text-heading shadow-card backdrop:bg-slate/40"
      >
        {rowActionPatient ? (
          <div className="p-5">
            <header className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 id="patient-row-actions-title" className="font-heading text-lg font-semibold text-heading">
                  {rowActionPatient.patientName}
                </h2>
                <p className="mt-1 text-xs text-muted">
                  Patient ID: {rowActionPatient.patientId ?? rowActionPatient.id}
                </p>
              </div>
              <button
                type="button"
                onClick={closeRowActions}
                className="rounded-btn border border-divider px-3 py-1.5 text-sm font-semibold text-heading hover:bg-page"
              >
                Close
              </button>
            </header>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  const patientId = rowActionPatient.id;
                  closeRowActions();
                  void openDetails(patientId, "view");
                }}
                className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-heading hover:bg-page"
              >
                View
              </button>
              {tab !== "archived" ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const patientId = rowActionPatient.id;
                      closeRowActions();
                      void openDetails(patientId, "edit");
                    }}
                    className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-heading hover:bg-page"
                  >
                    Edit
                  </button>
                  <Link
                    href={`/admin/walk-ins?patientId=${rowActionPatient.id}`}
                    onClick={closeRowActions}
                    className="block rounded-lg px-3 py-2 text-sm font-medium text-heading hover:bg-page"
                  >
                    Book appointment
                  </Link>
                  <Link
                    href={`/admin/messages?patientId=${rowActionPatient.id}`}
                    onClick={closeRowActions}
                    className="block rounded-lg px-3 py-2 text-sm font-medium text-heading hover:bg-page"
                  >
                    Message
                  </Link>
                  <div className="my-1 border-t border-divider" />
                  <button
                    type="button"
                    onClick={() => {
                      const patient = rowActionPatient;
                      closeRowActions();
                      setArchiveRequest({ kind: "patient", patient });
                    }}
                    className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-heading hover:bg-page"
                  >
                    Archive
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      const patientId = rowActionPatient.id;
                      closeRowActions();
                      void restorePatient(patientId);
                    }}
                    className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-heading hover:bg-page disabled:opacity-60"
                  >
                    Restore
                  </button>
                  <div className="my-1 border-t border-divider" />
                  <button
                    type="button"
                    onClick={() => {
                      const patient = rowActionPatient;
                      closeRowActions();
                      setDeleteTarget(patient);
                      setDeleteConfirmation("");
                      setDeleteError("");
                    }}
                    className="w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-danger hover:bg-danger/10"
                  >
                    Delete permanently
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </dialog>

      {archiveRequest ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate/40 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="archive-patient-title"
            className="w-full max-w-md rounded-card border border-divider bg-white p-5 shadow-card"
          >
            <h2 id="archive-patient-title" className="font-heading text-lg font-semibold text-heading">Archive patient?</h2>
            <p className="mt-2 text-sm text-slate">
              {archiveRequest.kind === "patient"
                ? "Archive this patient? They will be hidden from the main list and can be restored anytime."
                : `Archive these ${archiveRequest.patientIds.length} patients? They will be hidden from the main list and can be restored anytime.`}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setArchiveRequest(null)}
                className="rounded-btn border border-divider px-4 py-2 text-sm font-semibold text-heading hover:bg-page disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void confirmArchive()}
                className="rounded-btn bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {actionBusy ? "Archiving…" : "Archive"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate/40 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-patient-title"
            className="w-full max-w-md rounded-card border border-divider bg-white p-5 shadow-card"
          >
            <h2 id="delete-patient-title" className="font-heading text-lg font-semibold text-heading">Delete patient permanently?</h2>
            <p className="mt-2 text-sm text-slate">This cannot be undone. Type {deletePatientId} to confirm.</p>
            <label className="mt-4 block">
              <span className="mb-1 block text-xs font-semibold text-slate">Patient ID</span>
              <input
                type="text"
                value={deleteConfirmation}
                onChange={(event) => {
                  setDeleteConfirmation(event.target.value);
                  setDeleteError("");
                }}
                autoComplete="off"
                className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading outline-none focus:border-primary"
                aria-label="Type patient ID to confirm permanent deletion"
              />
            </label>
            {deleteError ? <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{deleteError}</p> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmation("");
                  setDeleteError("");
                }}
                className="rounded-btn border border-divider px-4 py-2 text-sm font-semibold text-heading hover:bg-page disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy || deleteConfirmation !== deletePatientId}
                onClick={() => void confirmDelete()}
                className="rounded-btn bg-danger px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {actionBusy ? "Deleting…" : "Delete"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {details || detailsLoading || detailsError ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate/40 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="patient-details-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-card border border-divider bg-white p-5 shadow-card"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="patient-details-title" className="font-heading text-lg font-semibold text-heading">
                  {detailsMode === "edit" ? "Edit patient demographics" : "Patient details"}
                </h2>
                {details ? <p className="mt-1 text-xs text-muted">{details.patientId ?? details.id}</p> : null}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetails(null);
                  setDetailsError("");
                }}
                className="rounded-btn border border-divider px-3 py-1.5 text-sm font-semibold text-heading hover:bg-page"
              >
                Close
              </button>
            </div>
            {detailsLoading ? <p role="status" className="py-8 text-center text-sm text-muted">Loading patient details…</p> : null}
            {detailsError ? <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{detailsError}</p> : null}
            {details && detailsMode === "view" ? (
              <>
                <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                  {[
                    ["Patient Name", details.fullName],
                    ["Birthdate", details.birthDate ?? "—"],
                    ["Sex", details.sex ?? "—"],
                    ["Contact number", details.phone ?? "—"],
                    ["Email", details.email ?? "—"],
                    ["Address", details.address ?? "—"],
                    ["Emergency contact", details.emergencyContact ?? "—"],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg bg-page/70 p-3">
                      <dt className="text-[11px] font-semibold text-muted">{label}</dt>
                      <dd className="mt-1 break-words text-sm text-heading">{value}</dd>
                    </div>
                  ))}
                </dl>
                {!details.archived ? (
                  <div className="mt-5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setDetailsMode("edit")}
                      className="rounded-btn bg-primary px-4 py-2 text-sm font-semibold text-white"
                    >
                      Edit demographics
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}
            {details && detailsMode === "edit" ? (
              <form className="mt-5 space-y-4" onSubmit={(event) => void saveDetails(event)}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-slate">First and last name</span>
                    <input
                      required
                      minLength={2}
                      maxLength={120}
                      value={draft.fullName}
                      onChange={(event) => setDraft((current) => ({ ...current, fullName: event.target.value }))}
                      className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading outline-none focus:border-primary"
                    />
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-slate">Birthdate</span>
                    <input
                      type="date"
                      value={draft.birthDate}
                      onChange={(event) => setDraft((current) => ({ ...current, birthDate: event.target.value }))}
                      className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading"
                    />
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-slate">Sex</span>
                    <select
                      value={draft.sex}
                      onChange={(event) => setDraft((current) => ({ ...current, sex: event.target.value as PatientDraft["sex"] }))}
                      className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading"
                    >
                      <option value="">Not specified</option>
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-slate">Contact number</span>
                    <input
                      type="tel"
                      value={draft.phone}
                      onChange={(event) => setDraft((current) => ({ ...current, phone: event.target.value }))}
                      placeholder="0917 123 4567"
                      className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading outline-none focus:border-primary"
                    />
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-slate">Email</span>
                    <input
                      type="email"
                      value={draft.email}
                      onChange={(event) => setDraft((current) => ({ ...current, email: event.target.value }))}
                      className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading outline-none focus:border-primary"
                    />
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-slate">Address</span>
                    <input
                      maxLength={300}
                      value={draft.address}
                      onChange={(event) => setDraft((current) => ({ ...current, address: event.target.value }))}
                      className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading outline-none focus:border-primary"
                    />
                  </label>
                  <label className="sm:col-span-2">
                    <span className="mb-1 block text-xs font-semibold text-slate">Emergency contact (name, relationship, number)</span>
                    <input
                      maxLength={200}
                      value={draft.emergencyContact}
                      onChange={(event) => setDraft((current) => ({ ...current, emergencyContact: event.target.value }))}
                      className="w-full rounded-btn border border-divider px-3 py-2 text-sm text-heading outline-none focus:border-primary"
                    />
                  </label>
                </div>
                {detailsError ? <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{detailsError}</p> : null}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={detailsBusy}
                    onClick={() => setDetailsMode("view")}
                    className="rounded-btn border border-divider px-4 py-2 text-sm font-semibold text-heading hover:bg-page disabled:opacity-60"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={detailsBusy}
                    className="rounded-btn bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {detailsBusy ? "Saving…" : "Save"}
                  </button>
                </div>
              </form>
            ) : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}
