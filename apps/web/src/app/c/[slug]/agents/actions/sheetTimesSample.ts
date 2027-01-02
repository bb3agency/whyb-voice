/** Made-up times for the pictures the founder approves; goes when the server reads the sheet. */
const at = (day: string, free: string[], taken: string[], order: string[]) => ({
  day,
  times: order.filter((t) => free.includes(t) || taken.includes(t)).map((time) => ({ time, free: free.includes(time) })),
});
const ALL = ["10:00 AM", "11:30 AM", "1:00 PM", "3:00 PM", "4:30 PM", "6:00 PM"];
export const SAMPLE = {
  headings: ["Date", "Time", "Villa", "Visitor", "Mobile", "Remarks"],
  columns: { day: "Date", time: "Time", name: "Visitor", phone: "Mobile" },
  days: [
    at("Sun 3 Jan", ["3:00 PM", "4:30 PM"], ["10:00 AM", "11:30 AM"], ALL),
    at("Mon 4 Jan", ["10:00 AM", "11:30 AM", "4:30 PM"], ["3:00 PM"], ALL),
    at("Tue 5 Jan", ["11:30 AM", "1:00 PM", "3:00 PM", "6:00 PM"], [], ALL),
    at("Thu 7 Jan", ["10:00 AM", "4:30 PM"], ["3:00 PM"], ALL),
    at("Sat 9 Jan", ["10:00 AM"], ["11:30 AM", "1:00 PM", "3:00 PM"], ALL),
  ],
  file: () =>
    typeof window !== "undefined" && window.location.search.includes("nofile")
      ? {}
      : { spreadsheetId: "1SampleSampleSampleSampleSample", name: "Villa visit times", worksheet: "Site visits" },
  unread: () =>
    typeof window !== "undefined" && window.location.search.includes("unread") ? [{ row: 14, holds: "evening" }] : [],
};
