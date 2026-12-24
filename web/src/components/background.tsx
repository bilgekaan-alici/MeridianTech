"use client";
import { useEffect } from "react";
import { markResultsOpened, saveWeeklyForecast } from "@/lib/actions/intel";

/** Runs one small server action after the page is shown. It never holds the page up, and a failure does not disturb the person. */
export function RunOnce({ job }: { job: "weekly-forecast" | "results-opened" }) {
  useEffect(() => {
    void (job === "weekly-forecast" ? saveWeeklyForecast() : markResultsOpened()).catch(() => {});
  }, [job]);
  return null;
}
