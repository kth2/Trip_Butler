import type { BookingSite } from "./booking";
import type { Guide, Place, PlanDay, Style } from "./planner";
export type { TripFlight } from "./stay";

export type Cabin = "economy" | "premium_economy" | "business" | "first";
export type MaxStops = "any" | "non_stop" | "one_stop" | "two_stops";
export type Baggage = "carry_on" | "checked";
export type TripType = "one_way" | "round_trip";
export type Verdict = "buy" | "wait" | "not_enough_data";

export interface Preferences {
  id: number;
  /** App language: "en", "zh-Hans" or "zh-Hant" (missing before the database update). */
  language?: string;
  default_origins: string[];
  departure_countries: string[];
  adults: number;
  children: number;
  infants_in_seat: number;
  infants_on_lap: number;
  budget_myr: number | null;
  trip_nights_min: number | null;
  trip_nights_max: number | null;
  flexible_nights_options: number[];
  window_start_days: number;
  window_end_days: number;
  cabin: Cabin;
  max_stops: MaxStops;
  baggage: Baggage;
  checked_bags: number;
  check_interval_hours: number;
  searches_per_check: number;
  results_per_search: number;
  request_delay_seconds: number;
  currency: string;
  buy_percentile: number;
  min_comparable_medium: number;
  min_comparable_high: number;
  history_days: number;
  checked_bag_fee_myr: number;
  stop_penalty_myr: number;
  alert_cooldown_hours: number;
  alert_min_drop_pct: number;
  alert_auto_dismiss_days?: number;
  alerts_enabled: boolean;
  airlines_only: string[];
  airlines_blocked: string[];
  booking_sites?: BookingSite[];
  plan_stops_per_day?: number;
  plan_radius_km?: number;
  plan_kinds?: string[];
  stay_checkin_hour?: number;
  stay_checkout_hour?: number;
  stay_night_before_hour?: number;
  airport_buffer_minutes?: number;
  arrival_transfer_minutes?: number;
  plan_day_start_hour?: number;
  plan_day_end_hour?: number;
}

export interface Watch {
  id: string;
  name: string | null;
  active: boolean;
  origins: string[] | null;
  destination_type: string;
  destination: string | null;
  trip_type: TripType;
  depart_from: string | null;
  depart_to: string | null;
  trip_nights_min: number | null;
  trip_nights_max: number | null;
  adults: number | null;
  children: number | null;
  infants_in_seat: number | null;
  infants_on_lap: number | null;
  cabin: Cabin | null;
  max_stops: MaxStops | null;
  baggage: Baggage | null;
  checked_bags: number | null;
  budget_myr: number | null;
  /** Alert as soon as a fare is at or under this (RM). */
  target_price_myr?: number | null;
  check_interval_hours: number | null;
  next_check_at: string;
  search_cursor?: number;
  /** Written by the collector while it searches this route; null when idle. */
  search_progress?: SearchProgress | null;
  last_checked_at: string | null;
  last_status: string | null;
  last_error: string | null;
  created_at: string;
  booked_at?: string | null;
  booked_price?: number | null;
  booked_note?: string | null;
  /** NULL follows Settings; an empty list means no limit for this route. */
  airlines_only?: string[] | null;
  airlines_blocked?: string[] | null;
  booked_observation_id?: number | null;
}

export interface Seller {
  name: string;
  price: number;
  currency: string | null;
  is_airline: boolean;
  fare: string | null;
  url: string | null;
}

/** Who flies it and where to buy it (null on fares collected before this existed). */
export interface BookingInfo {
  airline_names?: string[] | null;
  flight_numbers?: string[] | null;
  booking_url?: string | null;
  seller_name?: string | null;
  seller_is_airline?: boolean | null;
  seller_price?: number | null;
  seller_url?: string | null;
  sellers?: Seller[] | null;
}

export interface BestCurrent extends BookingInfo {
  watch_id: string;
  observation_id: number;
  origin: string;
  destination: string;
  trip_type: TripType;
  depart_date: string;
  return_date: string | null;
  price: number;
  currency: string;
  airlines: string[] | null;
  stops: number | null;
  duration_minutes: number | null;
  observed_at: string;
  verify_url: string | null;
  adjusted_price_myr: number | null;
  price_percentile: number | null;
  comparable_count: number | null;
  verdict: Verdict | null;
  confidence: "high" | "medium" | "low" | null;
  reasons: string[] | null;
}

/** The cheapest fare of each stop count in a route's latest check (watch_best_by_stops). */
export interface BestByStops extends BookingInfo {
  watch_id: string;
  /** Stops on the busier direction: 0 direct, 1 up to one stop each way, 2 two or more. */
  leg_stops: number;
  observation_id: number;
  origin: string;
  destination: string;
  depart_date: string;
  return_date: string | null;
  price: number;
  currency: string;
  adjusted_price_myr: number | null;
  verdict: Verdict | null;
  confidence: "high" | "medium" | "low" | null;
  airlines: string[] | null;
  stops: number | null;
  duration_minutes: number | null;
  /** The shortest trip time among this stop count's fares. */
  fastest_minutes: number | null;
  depart_time: string | null;
  observed_at: string;
  verify_url: string | null;
}

export interface DailyPrice {
  watch_id: string;
  day_myt: string;
  min_price: number;
  currency: string;
  fares: number;
  /** The fare behind the price (watch_day_best); missing for hotels and Google's history. */
  origin?: string | null;
  depart_date?: string | null;
  return_date?: string | null;
  airlines?: string[] | null;
  airline_names?: string[] | null;
  stops?: number | null;
}

/** What Google said about the price of one pair of travel dates (watch_price_insights). */
export interface PriceInsight {
  watch_id: string;
  origin: string;
  depart_date: string;
  return_date: string | null;
  observed_at: string;
  /** Cheapest fare kept from the same search (group total). */
  price: number;
  currency: string;
  lowest_price: number;
  typical_low: number | null;
  typical_high: number | null;
  /** [unix seconds, price] per day, about 60 days. */
  price_history: [number, number][] | null;
}

export interface Observation extends BookingInfo {
  id: number;
  run_id: string | null;
  source: string;
  origin: string;
  destination: string;
  depart_date: string;
  return_date: string | null;
  price: number;
  currency: string;
  airlines: string[] | null;
  stops: number | null;
  duration_minutes: number | null;
  depart_time: string | null;
  return_depart_time?: string | null;
  observed_at: string;
  verify_url: string | null;
  rank_in_search: number | null;
  /** Stops going out and coming back, from the raw search result. */
  out_stops?: string | null;
  back_stops?: string | null;
}

export interface Alert {
  id: string;
  watch_id: string | null;
  created_at: string;
  title: string;
  body: string | null;
  verify_url: string | null;
  price: number | null;
  dismissed_at: string | null;
}

export interface Airport {
  iata_code: string;
  name: string;
  municipality: string | null;
  country_code: string;
  latitude?: number | null;
  longitude?: number | null;
  airport_type?: string | null;
  name_zh_hans?: string | null;
  name_zh_hant?: string | null;
  city_zh_hans?: string | null;
  city_zh_hant?: string | null;
}

export interface CollectorRun {
  started_at: string;
  finished_at: string | null;
  status: string;
  searches_attempted: number;
  searches_failed: number;
  observations_written: number;
}

export type Region = "anywhere" | "asia" | "europe" | "oceania" | "africa" | "north_america" | "south_america";

export interface ExploreRequest {
  id: string;
  created_at: string;
  origins: string[] | null;
  region: Region;
  depart_from: string;
  depart_to: string;
  nights_min: number | null;
  nights_max: number | null;
  one_way: boolean;
  budget_myr: number | null;
  adults: number | null;
  status: "pending" | "running" | "done" | "failed";
  error: string | null;
  finished_at: string | null;
  searches: number;
  destinations: number;
}

export interface ExploreResult {
  id: number;
  request_id: string;
  origin: string;
  destination_airport: string | null;
  destination_name: string;
  country: string | null;
  depart_date: string;
  return_date: string | null;
  price: number | null;
  currency: string | null;
  airline: string | null;
  stops: number | null;
  duration_minutes: number | null;
  image_url: string | null;
  confirmed_observation_id: number | null;
  confirmed_price: number | null;
  confirmed_at: string | null;
  confirm_error: string | null;
}

export interface HotelWatch {
  id: string;
  created_at: string;
  name: string | null;
  active: boolean;
  trip_watch_id: string | null;
  city: string;
  hotel_query: string | null;
  checkin: string;
  checkout: string;
  adults: number | null;
  rooms: number;
  min_stars: number | null;
  min_rating: number | null;
  budget_night_myr: number | null;
  check_interval_hours: number | null;
  next_check_at: string;
  last_checked_at: string | null;
  last_status: string | null;
  last_error: string | null;
  booked_at: string | null;
  booked_price: number | null;
  follow_flight?: boolean;
  dates_note?: string | null;
}

export interface HotelSeller {
  name: string;
  price: number;
  currency: string | null;
  is_hotel: boolean;
  url: string | null;
}

export interface HotelBest {
  hotel_watch_id: string;
  observation_id: number;
  hotel_name: string;
  stars: number | null;
  rating: number | null;
  reviews: number | null;
  checkin: string;
  checkout: string;
  nights: number;
  price_nightly: number | null;
  price_total: number;
  currency: string;
  deal: string | null;
  page_url: string | null;
  seller_name: string | null;
  seller_price: number | null;
  seller_url: string | null;
  sellers: HotelSeller[] | null;
  observed_at: string;
  total_myr: number | null;
  nightly_myr: number | null;
  price_percentile: number | null;
  comparable_count: number | null;
  verdict: Verdict | null;
  confidence: "high" | "medium" | "low" | null;
  reasons: string[] | null;
}

export interface HotelObservation {
  id: number;
  observed_at: string;
  hotel_name: string;
  stars: number | null;
  rating: number | null;
  reviews: number | null;
  price_nightly: number | null;
  price_total: number;
  currency: string;
  deal: string | null;
  page_url: string | null;
  rank_in_search: number | null;
}

export interface HotelDaily {
  hotel_watch_id: string;
  day_myt: string;
  min_total_myr: number;
  checks: number;
}

export interface HotelProfile {
  id: string;
  name_key: string;
  hotel_name: string;
  city: string | null;
  official_url: string | null;
  shortlisted: boolean;
  note: string | null;
  lat: number | null;
  lon: number | null;
}

export interface HotelQuote {
  id: number;
  created_at: string;
  hotel_watch_id: string | null;
  hotel_name: string;
  seller: string;
  price_total: number;
  currency: string;
  total_myr: number | null;
  fx_rate: number | null;
  url: string | null;
  note: string | null;
}

export interface TripPlan {
  id: string;
  created_at: string;
  updated_at: string;
  name: string | null;
  trip_watch_id: string | null;
  hotel_watch_id: string | null;
  city: string;
  start_date: string;
  end_date: string;
  base_name: string | null;
  base_lat: number | null;
  base_lon: number | null;
  stops_per_day: number | null;
  radius_km: number | null;
  kinds: string[] | null;
  /** How the days are arranged (planner STYLES). */
  style?: Style | null;
  places: Place[];
  days: PlanDay[];
  guide: Guide | null;
}

export interface SearchProgress {
  stage: "queued" | "searching" | "saving";
  /** Routes searched before this one (queued). */
  ahead?: number;
  done?: number;
  total?: number;
  /** When this route's searches began. */
  started?: string;
  /** When the collector last wrote this. */
  at?: string;
}
