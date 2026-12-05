export type { ReportData, Person } from './data.js';
export { planSvg } from './svg.js';
export type { PlanLayer } from './svg.js';
export { coordinateReportDefinition, fechaLarga } from './coordinateReport.js';
export { coordinateReportDocx, docxToBuffer } from './docx.js';
export { validationReportDefinition, surfaceCertificateDefinition, graphicRepresentationDefinition, colindantesReportDefinition, affectionReportDefinition, ageReportDefinition, afeccionesReportDefinition } from './procedureReports.js';
export type { Colindante, AfeccionReportRow } from './procedureReports.js';
export { sheetLayout, frameLayout, sheetSvg, planSheetDefinition, backgroundPixels, STANDARD_SCALES } from './planSheet.js';
export type { SheetLayout, PlanSheetData, Paper, Orientation } from './planSheet.js';
