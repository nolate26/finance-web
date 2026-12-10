import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Performance attribution de los fondos de Brasil (bz_performance_attribution), cargada
// desde los Excel mensuales PA_DD_MM_YYYY.xlsx. Todo en puntos base.
//   ?fund=PATRIA LONG BIASED           → último informe
//   ?fund=PATRIA LONG BIASED&date=…    → informe de esa fecha

export interface BzSectorRow {
  label: string;
  isTotal: boolean;
  officialBps: number | null;
  ibovBps: number | null;
  diffBps: number | null;
}

export interface BzRankRow {
  label: string;
  bps: number | null;
}

export interface BzPeriod {
  sectors: BzSectorRow[];
  best: BzRankRow[];
  worst: BzRankRow[];
}

export interface BzAttributionResponse {
  date: string;
  /** Fechas con informe cargado, de la más nueva a la más vieja. */
  dates: string[];
  mtd: BzPeriod;
  ytd: BzPeriod;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const fund = searchParams.get("fund");
  if (!fund) return NextResponse.json({ error: "fund parameter required" }, { status: 400 });

  const dateRecords = await prisma.bzPerformanceAttribution.findMany({
    where: { fund },
    select: { reportDate: true },
    distinct: ["reportDate"],
    orderBy: { reportDate: "desc" },
  });
  const dates = dateRecords.map((r) => isoDay(r.reportDate));
  const date = searchParams.get("date") ?? dates[0];
  if (!date || !dates.includes(date)) {
    return NextResponse.json({ error: `No attribution data for fund "${fund}"` }, { status: 404 });
  }

  const rows = await prisma.bzPerformanceAttribution.findMany({
    where: { fund, reportDate: new Date(date) },
    orderBy: { rank: "asc" },
  });

  const build = (period: string): BzPeriod => {
    const own = rows.filter((r) => r.period === period);
    const ranking = (section: string): BzRankRow[] =>
      own.filter((r) => r.section === section).map((r) => ({ label: r.label, bps: r.officialBps }));
    return {
      sectors: own
        .filter((r) => r.section === "sector" || r.section === "total")
        .map((r) => ({
          label: r.label,
          isTotal: r.section === "total",
          officialBps: r.officialBps,
          ibovBps: r.ibovBps,
          diffBps: r.diffBps,
        })),
      best: ranking("best"),
      worst: ranking("worst"),
    };
  };

  const body: BzAttributionResponse = { date, dates, mtd: build("MTD"), ytd: build("YTD") };
  return NextResponse.json(body);
}
