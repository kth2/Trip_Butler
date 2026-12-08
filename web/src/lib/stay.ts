/** Hotel dates and day-plan hours from the trip's flight.
 * Same rules as collector/src/butler_collector/stay.py, so the dates shown are the dates searched. */

export interface TripFlight {
  watch_id: string;
  observation_id: number;
  booked: boolean;
  origin: string;
  destination: string;
  trip_type: string;
  depart_date: string;
  return_date: string | null;
  depart_time: string | null;
  arrive_time: string | null; // local at destination
  return_depart_time: string | null; // local at destination
  return_arrive_time: string | null;
  flight_numbers: string[] | null;
  airline_names: string[] | null;
}

export interface StayRules {
  stay_checkin_hour?: number;
  stay_checkout_hour?: number;
  stay_night_before_hour?: number;
  airport_buffer_minutes?: number;
  arrival_transfer_minutes?: number;
  plan_day_start_hour?: number;
  plan_day_end_hour?: number;
}

export interface Stay {
  checkin: string;
  checkout: string | null;
  notes: string[];
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Local wall-clock time "2027-03-10T13:20:00" as minutes since the epoch, with no time zone shifts. */
function parse(t: string | null | undefined): number | null {
  if (!t) return null;
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000;
}
const dateOf = (min: number) => new Date(min * 60000).toISOString().slice(0, 10);
const hourOf = (min: number) => new Date(min * 60000).getUTCHours();
const hm = (min: number) => new Date(min * 60000).toISOString().slice(11, 16);
const atHour = (min: number, h: number) => Math.floor(min / 1440) * 1440 + h * 60;
function dayName(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function hours(min: number): string {
  const h = Math.round((min / 60) * 2) / 2;
  return `${h} hour${h === 1 ? "" : "s"}`;
}
export function addDays(iso: string, n: number): string {
  return dateOf(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 60000 + n * 1440);
}

const pad = (h: number) => String(h).padStart(2, "0");

export function stayFromFlight(f: Partial<TripFlight>, r: StayRules): Stay | null {
  const checkinH = r.stay_checkin_hour ?? 15;
  const checkoutH = r.stay_checkout_hour ?? 12;
  const beforeH = r.stay_night_before_hour ?? 6;
  const buffer = r.airport_buffer_minutes ?? 180;
  const notes: string[] = [];
  let checkin: string;
  const arrive = parse(f.arrive_time);
  if (arrive !== null) {
    checkin = dateOf(arrive);
    if (beforeH && hourOf(arrive) < beforeH) {
      checkin = addDays(checkin, -1);
      notes.push(`You land ${dayName(dateOf(arrive))} at ${hm(arrive)}, so the stay starts the night before and a bed is ready when you arrive.`);
    } else {
      // Time between reaching the hotel and the usual check-in.
      const wait = atHour(arrive, checkinH) - arrive - (r.arrival_transfer_minutes ?? 90);
      notes.push(
        wait > 60
          ? `You land ${dayName(dateOf(arrive))} at ${hm(arrive)}, so you reach the hotel about ${hours(wait)} before the usual ${pad(checkinH)}:00 check-in: ask for early check-in or leave bags at the hotel.`
          : `You land ${dayName(dateOf(arrive))} at ${hm(arrive)}.`,
      );
    }
  } else if (f.depart_date) {
    checkin = f.depart_date;
    notes.push("Landing time unknown, so check-in is the departure date. Check the flight lands that day.");
  } else return null;

  let checkout: string | null = null;
  const takeOff = parse(f.return_depart_time);
  if (takeOff !== null) {
    const leave = takeOff - buffer;
    checkout = dateOf(leave);
    const gap = leave - atHour(leave, checkoutH);
    if (dateOf(leave) < dateOf(takeOff))
      notes.push(`Your flight home leaves ${dayName(dateOf(takeOff))} at ${hm(takeOff)}, so you head to the airport the evening before; check-out is that day.`);
    else if (gap > 120)
      notes.push(
        `Your flight home leaves at ${hm(takeOff)}: about ${hours(gap)} between the ${pad(checkoutH)}:00 check-out and leaving for the airport, so ask for a late check-out or leave bags at the hotel.`,
      );
    else notes.push(`Your flight home leaves ${dayName(dateOf(takeOff))} at ${hm(takeOff)}.`);
  } else if (f.return_date) checkout = f.return_date;
  if (checkout !== null && checkout <= checkin) checkout = addDays(checkin, 1);
  return { checkin, checkout, notes };
}

export interface DayWindow {
  /** Hours free for sightseeing that day. */
  hours: number;
  note: string | null;
}

/** Free hours on each plan day: the arrival day starts after landing and getting
 * to the hotel, the departure day ends when you leave for the airport. */
export function dayWindows(dates: string[], f: Partial<TripFlight> | null | undefined, r: StayRules): DayWindow[] {
  const start = r.plan_day_start_hour ?? 9;
  const end = r.plan_day_end_hour ?? 20;
  const full = Math.max(1, end - start);
  const arrive = parse(f?.arrive_time);
  const takeOff = parse(f?.return_depart_time);
  const leave = takeOff !== null ? takeOff - (r.airport_buffer_minutes ?? 180) : null;
  return dates.map((d) => {
    let from = start * 60;
    let to = end * 60;
    const notes: string[] = [];
    if (arrive !== null && dateOf(arrive) === d) {
      const ready = arrive + (r.arrival_transfer_minutes ?? 90);
      from = Math.max(from, (ready - Math.floor(arrive / 1440) * 1440));
      notes.push(`Land ${hm(arrive)}`);
    } else if (arrive !== null && d < dateOf(arrive)) {
      from = to; // before you arrive
      notes.push(`You land ${dayName(dateOf(arrive))}`);
    }
    if (leave !== null && takeOff !== null) {
      if (dateOf(leave) === d) {
        to = Math.min(to, leave - Math.floor(leave / 1440) * 1440);
        notes.push(`leave for the airport by ${hm(leave)} (flight ${hm(takeOff)}${dateOf(takeOff) !== d ? " after midnight" : ""})`);
      } else if (d > dateOf(leave)) {
        to = from;
        notes.push(`flight home ${hm(takeOff)}`);
      }
    }
    const h = Math.max(0, (to - from) / 60);
    const note = notes.length ? notes.join(", ").replace(/^./, (c) => c.toUpperCase()) : null;
    return { hours: Math.round(Math.min(h, full) * 10) / 10, note };
  });
}

/** Stops for each day, in proportion to its free hours (a full day gets perDay). */
export function capacityFromWindows(windows: DayWindow[], perDay: number, r: StayRules): number[] {
  const full = Math.max(1, (r.plan_day_end_hour ?? 20) - (r.plan_day_start_hour ?? 9));
  return windows.map((w) => Math.max(0, Math.round((perDay * w.hours) / full)));
}

/** First and last day of a day plan: the day you land to the day you leave for the airport. */
export function planDatesFromFlight(f: Partial<TripFlight>, r: StayRules): { start: string; end: string | null } | null {
  const arrive = parse(f.arrive_time);
  const start = arrive !== null ? dateOf(arrive) : f.depart_date ?? null;
  if (!start) return null;
  const takeOff = parse(f.return_depart_time);
  const end = takeOff !== null ? dateOf(takeOff - (r.airport_buffer_minutes ?? 180)) : f.return_date ?? null;
  return { start, end: end && end >= start ? end : null };
}
