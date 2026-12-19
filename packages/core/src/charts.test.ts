import { describe, expect, it } from "vitest";
import { chartFromSheet, chartFromTable, chartMarkup, parseChartNumber, resolveChartData } from "./charts.js";

describe("charts", () => {
  it("reads categories and series from a header table", () => {
    const data = chartFromTable({
      id: "table",
      type: "table",
      rows: 3,
      columns: 3,
      headerRow: true,
      cells: [["", "Apples", "Pears"], ["North", "4", "5"], ["South", "2", "9"]]
    });
    expect(data.categories).toEqual(["North", "South"]);
    expect(data.series.map((series) => series.name)).toEqual(["Apples", "Pears"]);
    expect(data.series[1]?.values).toEqual([5, 9]);
  });

  it("parses numbers and draws a bar chart", () => {
    expect(parseChartNumber("1,200")).toBe(1200);
    const svg = chartMarkup({
      chart: "bar",
      categories: ["A", "B"],
      series: [{ name: "One", values: [2, 4] }],
      legend: true,
      valueLabels: false,
      width: 400,
      height: 240
    }, []);
    expect(svg).toContain("<rect");
    expect(svg).toContain("One");
  });

  it("keeps a fractional maximum and a decimal comma", () => {
    expect(parseChartNumber("1,5")).toBe(1.5);
    expect(parseChartNumber("1,234")).toBe(1234);
    const svg = chartMarkup({
      chart: "bar",
      categories: ["A", "B"],
      series: [{ name: "Small", values: [0.2, 0.5], color: "\"><img>" }],
      legend: false,
      valueLabels: false,
      width: 400,
      height: 240
    }, []);
    expect(svg).toContain(">0.5<");
    expect(svg).not.toContain("><img>");
    expect(svg).toContain("&quot;&gt;&lt;img&gt;");
  });

  it("paints a pie swatch with the same color as its slice", () => {
    const svg = chartMarkup({
      chart: "pie",
      categories: ["A", "B"],
      series: [{ name: "One", values: [1, 3], color: "#112233" }, { name: "Hidden", values: [9], color: "#abcdef" }],
      legend: false,
      valueLabels: false,
      width: 400,
      height: 240
    }, []);
    const slices = svg.match(/fill="#112233"|fill="#f97316"/g) ?? [];
    expect(slices.filter((fill) => fill.includes("#112233"))).toHaveLength(2);
    expect(svg).not.toContain("#abcdef");
  });

  it("uses the sheet when a linked table is missing and numbers a blank category", () => {
    const resolved = resolveChartData({
      chart: "bar",
      categories: ["Ignored"],
      series: [{ name: "Old", values: [9] }],
      legend: false,
      valueLabels: false,
      width: 100,
      height: 80,
      dataLink: { elementId: "missing" },
      sheet: { headers: ["Place", "Units"], roles: ["category", "series"], rows: [["  ", "4"], ["South", "2"]] }
    }, []);
    expect(resolved.categories).toEqual(["1", "South"]);
    expect(resolved.series[0]?.values).toEqual([4, 2]);
    const negative = chartMarkup({
      chart: "bar",
      categories: ["A", "B"],
      series: [{ name: "Loss", values: [-5, -2] }],
      legend: false,
      valueLabels: true,
      width: 400,
      height: 240
    }, []);
    expect(negative).toContain(">-5<");
    expect(negative).toContain(">-2<");
    expect(chartFromSheet({ headers: ["Only"], roles: ["series"], rows: [["3"], [""]] }, []).series[0]?.values).toEqual([3, 0]);
  });
});
