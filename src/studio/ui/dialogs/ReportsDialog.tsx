/** Checks, schedules, power supplies and loads, worked out from the design. */
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { MAX_DRIVER_RESERVE_PCT } from "../../model/schema";
import {
  deviceScheduleTable,
  driverPlanTable,
  findingsTable,
  fixtureScheduleTable,
  hasLengthChoice,
  linearScheduleTable,
  loadSummaryTable,
  studioReport,
  toCsv,
  type Finding,
  type LengthMode,
  type ReportTable,
  type Severity,
} from "../../report";
import { useGeometry, useStudio, useStudioState } from "../context";
import { Button, Dialog, Field, NumberInput, Segmented, Select } from "../controls";
import { saveFile, slug } from "../files";
import { Icon } from "../icons";
import { CitationNote } from "../ProductFields";
import "./reports.css";

type Tab = "checks" | "fixtures" | "linear" | "drivers" | "loads" | "devices";

const SEVERITY: Record<Severity, string> = { problem: "Problem", check: "Check", info: "Note" };

const CONFIRM = "Confirm every item with the maker before ordering.";

/** Saves a table where the person chooses, and says how that went; nothing when they stop. */
export async function saveTable(room: string, table: ReportTable): Promise<{ done?: string; problem?: string }> {
  try {
    const saved = await saveFile(`${slug(room)}-${slug(table.title)}.csv`, new Blob([toCsv(table)], { type: "text/csv" }));
    return saved ? { done: `${table.title} saved` } : {};
  } catch {
    return { problem: "The table couldn't be saved there. Close it in other programs or pick another name." };
  }
}

export function ReportsDialog({ onClose }: { onClose(): void }) {
  const { store, catalog, notify } = useStudio();
  const { document } = useStudioState();
  const geometry = useGeometry();
  const [tab, setTab] = useState<Tab>("checks");
  const [lengthMode, setLengthMode] = useState<LengthMode>("exact");
  const [problem, setProblem] = useState("");
  const report = useMemo(() => studioReport(document, geometry, catalog, { lengthMode }), [document, geometry, catalog, lengthMode]);
  const tables: Record<Tab, ReportTable> = {
    checks: findingsTable(report.checks),
    fixtures: fixtureScheduleTable(report.fixtures),
    linear: linearScheduleTable(report.linear),
    drivers: driverPlanTable(report.drivers),
    loads: loadSummaryTable(report.loads),
    devices: deviceScheduleTable(report.devices),
  };
  const table = tables[tab];
  const serious = report.checks.filter((finding) => finding.severity !== "info").length;

  const save = async () => {
    setProblem("");
    const result = await saveTable(document.name, table);
    if (result.done) notify(result.done);
    if (result.problem) setProblem(result.problem);
  };

  return (
    <Dialog
      wide
      title="Schedules and checks"
      onClose={onClose}
      footer={
        <>
          {problem ? (
            <span className="st-note is-problem" role="alert">
              {problem}
            </span>
          ) : (
            <span className="st-note">{CONFIRM}</span>
          )}
          <Button icon="save" disabled={table.rows.length === 0} onClick={() => void save()}>
            Save as CSV
          </Button>
        </>
      }
    >
      <Segmented<Tab>
        value={tab}
        onChange={(value) => {
          setTab(value);
          setProblem("");
        }}
        label="Report"
        options={[
          { value: "checks", label: serious > 0 ? `Checks (${serious})` : "Checks" },
          { value: "fixtures", label: "Fixtures" },
          { value: "linear", label: "Linear" },
          { value: "drivers", label: "Power supplies" },
          { value: "loads", label: "Loads" },
          { value: "devices", label: "Devices" },
        ]}
      />
      {tab === "linear" || tab === "drivers" ? (
        <div className="st-row is-tight">
          {hasLengthChoice(report.linear) ? (
            <Field label="Length to order where there is a choice">
              <Select value={lengthMode} onChange={(value) => setLengthMode(value as LengthMode)}>
                <option value="exact">Exact</option>
                <option value="optimal">Optimal</option>
              </Select>
            </Field>
          ) : null}
          <Field label="Spare capacity on every power supply">
            <NumberInput
              value={document.driverReservePct ?? 0}
              min={0}
              max={MAX_DRIVER_RESERVE_PCT}
              suffix="%"
              onCommit={(value) => {
                const driverReservePct = Math.round(value);
                store.change((doc) => (driverReservePct === (doc.driverReservePct ?? 0) ? doc : { ...doc, driverReservePct }));
              }}
            />
          </Field>
        </div>
      ) : null}
      {table.rows.length === 0 ? (
        <p className="st-empty">{table.empty}</p>
      ) : tab === "checks" ? (
        <Findings
          findings={report.checks}
          onShow={(finding) => {
            store.select(finding.target);
            onClose();
          }}
        />
      ) : (
        <Table table={table} />
      )}
      <Printed room={document.name} table={table} />
    </Dialog>
  );
}

function Findings({ findings, onShow }: { findings: Finding[]; onShow(finding: Finding): void }) {
  return (
    <ul className="st-findings">
      {findings.map((finding) => (
        <li key={finding.id} className={`is-${finding.severity}`}>
          <header>
            <em>{SEVERITY[finding.severity]}</em>
            <b>{finding.title}</b>
            {finding.target ? (
              <button type="button" className="st-link" onClick={() => onShow(finding)}>
                Show {finding.tags[0] ?? "it"}
              </button>
            ) : null}
          </header>
          <p>{finding.detail}</p>
          {finding.citations.length > 0 ? (
            <details>
              <summary>
                <Icon name="chevron" size={14} />
                Source
              </summary>
              {finding.citations.map((citation) => (
                <CitationNote key={`${citation.url}${citation.locator}`} citation={citation} />
              ))}
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Short cells stay on one line, longer ones wrap, and notes get room to spread. */
const cellWidth = (text: string) => (text.length > 90 ? " is-notes" : text.length > 32 ? " is-long" : "");

function Cells({ table }: { table: ReportTable }) {
  // Columns nothing fills only push the others off the screen. The CSV has them all.
  const shown = table.columns.map((column, index) => ({ ...column, index })).filter(({ index }) => table.rows.some((row) => row[index] !== ""));
  const line = (cells: string[]) =>
    shown.map(({ key, align, index }) => (
      <td key={key} className={`is-${align}${cellWidth(cells[index])}`}>
        {cells[index]}
      </td>
    ));
  return (
    <table>
      <thead>
        <tr>
          {shown.map((column) => (
            <th key={column.key} className={`is-${column.align}`} scope="col">
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, index) => (
          <tr key={index}>{line(row)}</tr>
        ))}
      </tbody>
      {table.total ? (
        <tfoot>
          <tr>{line(table.total)}</tr>
        </tfoot>
      ) : null}
    </table>
  );
}

const paragraphs = (lines: string[]) => lines.map((line) => <p key={line}>{line}</p>);

/** The notes are part of the order, so only the sources are folded away. */
function Table({ table }: { table: ReportTable }) {
  return (
    <>
      <div className="st-table" tabIndex={0} role="region" aria-label={table.title}>
        <Cells table={table} />
      </div>
      {table.footnotes.length > 0 ? <div className="st-footnotes">{paragraphs(table.footnotes)}</div> : null}
      {table.sources.length > 0 ? (
        <details className="st-footnotes">
          <summary>
            <Icon name="chevron" size={14} />
            Sources ({table.sources.length})
          </summary>
          {paragraphs(table.sources)}
        </details>
      ) : null}
    </>
  );
}

/** What the browser prints while the window is open. A window is cut off after one page, so the table gets a sheet of its own. */
function Printed({ room, table }: { room: string; table: ReportTable }) {
  return createPortal(
    <section className="st-print">
      <h1>
        {room}: {table.title}
      </h1>
      <p>{CONFIRM}</p>
      {table.rows.length > 0 ? <Cells table={table} /> : <p>{table.empty}</p>}
      {paragraphs(table.footnotes)}
      {paragraphs(table.sources)}
    </section>,
    window.document.body,
  );
}
