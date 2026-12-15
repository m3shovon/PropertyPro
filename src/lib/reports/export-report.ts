export type ReportExportFormat = "pdf" | "xlsx" | "csv";

export type ReportExportCell =
  | string
  | number
  | {
      value: string | number;
      display?: string;
    };

export interface ReportExportSection {
  title: string;
  columns: string[];
  rows: ReportExportCell[][];
}

export interface ReportExportDocument {
  title: string;
  subtitle?: string;
  generatedLabel: string;
  generatedAt: string;
  metadata?: Array<[string, string]>;
  sections: ReportExportSection[];
}

function rawCellValue(cell: ReportExportCell): string | number {
  return typeof cell === "object" ? cell.value : cell;
}

function displayCellValue(cell: ReportExportCell): string {
  if (typeof cell === "object") {
    return cell.display ?? String(cell.value);
  }
  return String(cell);
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function escapeCsvCell(value: string | number): string {
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function exportCsv(
  report: ReportExportDocument,
  filename: string,
): void {
  const rows: Array<Array<string | number>> = [
    [report.title],
    ...(report.subtitle ? [[report.subtitle]] : []),
    [report.generatedLabel, report.generatedAt],
    ...(report.metadata ?? []),
  ];

  for (const section of report.sections) {
    rows.push(
      [],
      [section.title],
      section.columns,
      ...section.rows.map((row) => row.map(rawCellValue)),
    );
  }

  const csv = `\uFEFF${rows
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\r\n")}`;
  downloadBlob(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    `${filename}.csv`,
  );
}

function safeWorksheetName(value: string, fallback: string): string {
  const cleaned = value.replace(/[\\/*?:\[\]]/g, " ").trim();
  return (cleaned || fallback).slice(0, 31);
}

async function exportExcel(
  report: ReportExportDocument,
  filename: string,
): Promise<void> {
  const ExcelJS = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PropertyPro";
  workbook.created = new Date();

  const usedNames = new Set<string>();
  const uniqueName = (requested: string, fallback: string) => {
    const base = safeWorksheetName(requested, fallback);
    let candidate = base;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      const marker = ` ${suffix}`;
      candidate = `${base.slice(0, 31 - marker.length)}${marker}`;
      suffix += 1;
    }
    usedNames.add(candidate);
    return candidate;
  };

  const overview = workbook.addWorksheet(uniqueName("Overview", "Overview"));
  overview.mergeCells("A1:B1");
  overview.getCell("A1").value = report.title;
  overview.getCell("A1").font = { bold: true, size: 18 };
  overview.getCell("A2").value = report.subtitle ?? "";
  overview.addRow([]);
  overview.addRow([report.generatedLabel, report.generatedAt]);
  for (const [label, value] of report.metadata ?? []) {
    overview.addRow([label, value]);
  }
  overview.getColumn(1).width = 24;
  overview.getColumn(2).width = 42;
  overview.getColumn(1).font = { bold: true };

  for (const [sectionIndex, section] of report.sections.entries()) {
    const worksheet = workbook.addWorksheet(
      uniqueName(section.title, `Section ${sectionIndex + 1}`),
    );
    const header = worksheet.addRow(section.columns);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF2563EB" },
    };
    header.alignment = { vertical: "middle" };
    header.height = 22;

    for (const row of section.rows) {
      worksheet.addRow(row.map(rawCellValue));
    }

    worksheet.views = [{ state: "frozen", ySplit: 1 }];
    worksheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: Math.max(section.columns.length, 1) },
    };

    worksheet.columns.forEach((column, index) => {
      if (!column) return;
      let maxLength = section.columns[index]?.length ?? 10;
      column.eachCell?.({ includeEmpty: true }, (cell) => {
        maxLength = Math.max(maxLength, String(cell.value ?? "").length);
      });
      column.width = Math.min(Math.max(maxLength + 2, 12), 36);
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const bytes = new Uint8Array(buffer as ArrayBuffer);
  downloadBlob(
    new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    `${filename}.xlsx`,
  );
}

async function exportPdf(
  report: ReportExportDocument,
  filename: string,
): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const widestSection = Math.max(
    ...report.sections.map((section) => section.columns.length),
    1,
  );
  const pdf = new jsPDF({
    orientation: widestSection > 6 ? "landscape" : "portrait",
    unit: "mm",
    format: "a4",
  });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = pageHeight - margin;
  let y = margin;

  const addPage = () => {
    pdf.addPage();
    y = margin;
  };
  const ensureSpace = (height: number) => {
    if (y + height > bottomLimit) addPage();
  };

  pdf.setTextColor(15, 23, 42);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  pdf.text(report.title, margin, y + 5);
  y += 11;

  if (report.subtitle) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    const subtitleLines = pdf.splitTextToSize(report.subtitle, contentWidth);
    pdf.text(subtitleLines, margin, y);
    y += subtitleLines.length * 4 + 2;
  }

  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`${report.generatedLabel}: ${report.generatedAt}`, margin, y);
  y += 5;
  for (const [label, value] of report.metadata ?? []) {
    pdf.text(`${label}: ${value}`, margin, y);
    y += 4;
  }
  y += 3;

  for (const section of report.sections) {
    ensureSpace(20);
    pdf.setTextColor(15, 23, 42);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.text(section.title, margin, y + 4);
    y += 8;

    if (section.columns.length === 0) continue;
    const columnWidth = contentWidth / section.columns.length;
    const headerHeight = 8;

    const drawHeader = () => {
      ensureSpace(headerHeight);
      pdf.setFillColor(37, 99, 235);
      pdf.rect(margin, y, contentWidth, headerHeight, "F");
      pdf.setTextColor(255, 255, 255);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(7);
      section.columns.forEach((column, index) => {
        const text = pdf
          .splitTextToSize(column, columnWidth - 3)
          .slice(0, 1);
        pdf.text(text, margin + index * columnWidth + 1.5, y + 5);
      });
      y += headerHeight;
    };

    drawHeader();

    if (section.rows.length === 0) {
      pdf.setTextColor(100, 116, 139);
      pdf.setFont("helvetica", "italic");
      pdf.text("No data", margin + 1.5, y + 5);
      y += 8;
      continue;
    }

    for (const [rowIndex, row] of section.rows.entries()) {
      const cellLines = section.columns.map((_, index) =>
        pdf
          .splitTextToSize(
            displayCellValue(row[index] ?? ""),
            columnWidth - 3,
          )
          .slice(0, 3),
      );
      const rowHeight = Math.max(
        7,
        Math.max(...cellLines.map((lines) => lines.length), 1) * 3.2 + 3,
      );
      if (y + rowHeight > bottomLimit) drawHeader();

      if (rowIndex % 2 === 1) {
        pdf.setFillColor(248, 250, 252);
        pdf.rect(margin, y, contentWidth, rowHeight, "F");
      }
      pdf.setDrawColor(226, 232, 240);
      pdf.line(margin, y + rowHeight, margin + contentWidth, y + rowHeight);
      pdf.setTextColor(30, 41, 59);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(7);
      cellLines.forEach((lines, index) => {
        pdf.text(lines, margin + index * columnWidth + 1.5, y + 4.5);
      });
      y += rowHeight;
    }
    y += 5;
  }

  downloadBlob(pdf.output("blob"), `${filename}.pdf`);
}

export async function exportReport(
  report: ReportExportDocument,
  format: ReportExportFormat,
  filename: string,
): Promise<void> {
  if (format === "csv") {
    exportCsv(report, filename);
    return;
  }
  if (format === "xlsx") {
    await exportExcel(report, filename);
    return;
  }
  await exportPdf(report, filename);
}
