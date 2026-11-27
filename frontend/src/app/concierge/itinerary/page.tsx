"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, Clock3, Compass, Hotel, LoaderCircle, MapPin, Plane, RefreshCw, ShieldCheck, Sparkles, Star } from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api";

type FlightLeg = {
  airline: string | null; flightNumber: string | null; departureAirport: string | null;
  departureCode: string | null; departureTime: string | null; arrivalAirport: string | null;
  arrivalCode: string | null; arrivalTime: string | null; aircraft: string | null;
};
type FlightOption = {
  direction: string; cabin: string; price: number; currency: string; durationMinutes: number | null;
  stops: number; legs: FlightLeg[]; source: string;
};
type HotelOption = {
  name: string; address: string | null; description: string | null; class: string | null;
  rating: number | null; reviewCount: number | null; amenities: string[];
  ratePerNight: number | null; displayedRatePerNight: string | null;
  totalStayRate: number | null; displayedTotalStayRate: string | null;
  currency: string; link: string | null; source: string;
};
type PlaceOption = {
  id: string; name: string; category: string | null; address: string | null;
  rating: number | null; reviewCount: number | null; description: string | null;
  openState: string | null; hours: string | null; mapsUrl: string; source: string;
};
type ItineraryResponse = {
  success: boolean;
  request: { id: string; status: string; createdAt: string };
  membership: { tier: string; benefits: string[] };
  preferences: { groundTransport: string | null; dining: string | null; beverages: string | null; specialRequests: string | null };
  itinerary: {
    trip: { origin: string; destination: string; departureDate: string | null; returnDate: string | null; returnDateAssumed: boolean; adults: number; adultsSpecified: boolean; budgetAmount: number | null; budgetCurrency: string; budgetScope: string; missing: string[] };
    generatedAt: string;
    providers: { flights: string; hotels: string; places: string };
    flights: { outbound: FlightOption[]; return: FlightOption[]; errors: string[] };
    hotels: HotelOption[];
    places: PlaceOption[];
    unavailable: Record<string, string>;
  };
};

function dateLabel(value?: string | null) {
  if (!value) return "Date unavailable";
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}
function money(value: number | null | undefined, currency = "INR") {
  if (value == null || !Number.isFinite(value)) return "Rate not returned";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}
function timeLabel(value: string | null) {
  if (!value) return "Time unavailable";
  const parsed = new Date(value.replace(" ", "T"));
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
function cabinLabel(value: string) { return value.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()); }

function ItineraryContent() {
  const params = useSearchParams();
  const requestId = params.get("requestId");
  const [plan, setPlan] = useState<ItineraryResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [adults, setAdults] = useState(1);
  const [origin, setOrigin] = useState("");

  const loadPlan = useCallback(async (adultCount?: number, originCity?: string) => {
    if (!requestId) return;
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams();
      if (adultCount) query.set("adults", String(adultCount));
      if (originCity) query.set("origin", originCity);
      const queryString = query.toString();
      const suffix = queryString ? `?${queryString}` : "";
      const response = await api.get<ItineraryResponse>(`/concierge/requests/${encodeURIComponent(requestId)}/itinerary${suffix}`);
      setPlan(response);
      setAdults(response.itinerary.trip.adults || adultCount || 1);
      setOrigin(response.itinerary.trip.origin || originCity || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load this submitted travel request.");
    } finally {
      setLoading(false);
    }
  }, [requestId]);

  useEffect(() => { void loadPlan(); }, [loadPlan]);

  const trip = plan?.itinerary.trip;
  const itineraryDays = useMemo(() => {
    if (!trip?.departureDate || !trip.returnDate) return [];
    const dates: string[] = [];
    const current = new Date(`${trip.departureDate}T00:00:00Z`);
    const end = new Date(`${trip.returnDate}T00:00:00Z`);
    for (let guard = 0; current <= end && guard < 10; guard++, current.setUTCDate(current.getUTCDate() + 1)) dates.push(current.toISOString().slice(0, 10));
    return dates;
  }, [trip?.departureDate, trip?.returnDate]);

  if (!requestId) return (
    <div className="mx-auto max-w-3xl p-8 lg:p-12">
      <Link href="/concierge" className="inline-flex items-center gap-2 text-sm text-gold hover:text-white"><ArrowLeft className="h-4 w-4" /> Return to Concierge</Link>
      <div className="mt-8 rounded-3xl border border-white/10 bg-white/[0.03] p-8">
        <Compass className="h-8 w-8 text-gold" />
        <h1 className="mt-4 text-3xl font-serif text-white">Your trip plan</h1>
        <p className="mt-3 text-platinum/60">Open this page from an approved trip or hotel request to load current hotel, flight and destination listings where available.</p>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-7 p-6 pb-16 lg:p-10">
      <Link href="/concierge" className="inline-flex items-center gap-2 text-sm text-gold hover:text-white"><ArrowLeft className="h-4 w-4" /> Concierge</Link>

      {loading && !plan && <div className="flex min-h-[50vh] flex-col items-center justify-center text-platinum/60"><LoaderCircle className="h-8 w-8 animate-spin text-gold" /><p className="mt-4">Searching current travel listings…</p></div>}
      {error && <div className="flex items-start gap-3 rounded-2xl border border-red-400/30 bg-red-400/5 p-5 text-red-100"><AlertCircle className="mt-0.5 h-5 w-5 shrink-0" /><div><p>{error}</p><button onClick={() => void loadPlan(adults)} className="mt-3 text-sm underline">Try again</button></div></div>}

      {plan && trip && (
        <>
          <header className="rounded-3xl border border-gold/20 bg-gradient-to-br from-gold/10 via-white/[0.03] to-transparent p-6 lg:p-9">
            <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
              <div>
                <div className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-gold"><Sparkles className="h-4 w-4" /> Personal travel plan</div>
                <h1 className="mt-3 text-3xl font-serif text-white lg:text-4xl">{trip.origin ? <>{trip.origin} <span className="text-gold">to</span> </> : null}{trip.destination || "Your destination"}</h1>
                <p className="mt-3 flex items-center gap-2 text-platinum/70"><CalendarDays className="h-4 w-4 text-gold" /> {dateLabel(trip.departureDate)} – {dateLabel(trip.returnDate)}</p>
                {trip.budgetAmount && <p className="mt-2 text-sm text-platinum/65">Budget mentioned: {money(trip.budgetAmount, trip.budgetCurrency)}{trip.budgetScope === "unspecified" ? " · per-person or total not confirmed" : trip.budgetScope === "per_person" ? " per person" : " total"}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs text-platinum/60">Adults <input type="number" min={1} max={9} value={adults} onChange={e => setAdults(Math.max(1, Math.min(9, Number(e.target.value) || 1)))} className="ml-2 w-16 rounded-lg border border-white/10 bg-black/40 px-2 py-2 text-white" /></label>
                <button onClick={() => void loadPlan(adults)} disabled={loading} className="inline-flex items-center gap-2 rounded-xl bg-gold px-4 py-2.5 text-sm font-semibold text-onyx disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh options</button>
              </div>
            </div>
            {!trip.origin && trip.destination && <div className="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-gold/20 bg-black/20 p-4">
              <label className="grid gap-1 text-xs text-platinum/60">Departure city
                <select value={origin} onChange={e => setOrigin(e.target.value)} className="min-w-56 rounded-lg border border-white/10 bg-[#111] px-3 py-2.5 text-sm text-white">
                  <option value="">Choose a departure city</option>
                  {[["Mumbai", "BOM"], ["Delhi", "DEL"], ["Bengaluru", "BLR"], ["Chennai", "MAA"], ["Hyderabad", "HYD"], ["Kolkata", "CCU"], ["Pune", "PNQ"]].map(([city, code]) => <option key={code} value={city}>{city} ({code})</option>)}
                </select>
              </label>
              <button onClick={() => void loadPlan(adults, origin)} disabled={loading || !origin} className="rounded-xl bg-gold px-4 py-2.5 text-sm font-semibold text-onyx disabled:opacity-50">Search flights</button>
            </div>}
            {!trip.adultsSpecified && <p className="mt-4 text-xs text-amber-100">The request did not include a traveler count; results currently assume one adult. Change the count above and refresh to update fares and hotel rates.</p>}
            {trip.returnDateAssumed && <p className="mt-2 text-xs text-amber-100">The return date is inferred from the 4-day trip length. Please confirm it before relying on the return flight or hotel quote.</p>}
            <p className="mt-5 text-xs text-platinum/45">Options are live search results, not bookings. Fares, room prices, availability and operating hours can change; confirm with the provider before purchase.</p>
            {trip.missing?.length > 0 && <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-100">{trip.departureDate && !trip.returnDate ? "The return date is missing. Outbound flights and destination places can still be shown; return fares and hotel rates need a return date." : !trip.origin && trip.destination ? "Choose a departure city above to search commercial flights. Hotel and destination searches can still use the dates and destination in this request." : `This request is missing ${trip.missing.join(" and ")}. Add the missing details in chat to search the remaining options.`}</p>}
          </header>

          <section className="grid gap-4 sm:grid-cols-3">
            <SourceBadge label="Commercial flights" status={plan.itinerary.providers.flights} />
            <SourceBadge label="Hotels" status={plan.itinerary.providers.hotels} />
            <SourceBadge label="Places to explore" status={plan.itinerary.providers.places} />
          </section>

          <section className="space-y-4">
            <SectionHeading icon={<Plane className="h-5 w-5" />} title="Commercial flight options" subtitle="Business and First fares returned for each direction." />
            <div className="grid gap-5 xl:grid-cols-2">
              <FlightList title={`Outbound · ${dateLabel(trip.departureDate)}`} flights={plan.itinerary.flights.outbound} hasRoute={Boolean(trip.origin)} />
              <FlightList title={`Return · ${dateLabel(trip.returnDate)}`} flights={plan.itinerary.flights.return} hasRoute={Boolean(trip.origin)} />
            </div>
            {plan.itinerary.unavailable.flights && <UnavailableNote>{plan.itinerary.unavailable.flights}</UnavailableNote>}
          </section>

          <section className="space-y-4">
            <SectionHeading icon={<Hotel className="h-5 w-5" />} title={trip.destination ? `Hotels in ${trip.destination}` : "Hotel options"} subtitle={`${dateLabel(trip.departureDate)} check-in · ${dateLabel(trip.returnDate)} check-out · rates are for ${adults} adult${adults === 1 ? "" : "s"}.`} />
            {plan.itinerary.hotels.length ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{plan.itinerary.hotels.map((hotel, index) => <HotelCard key={`${hotel.name}-${index}`} hotel={hotel} />)}</div> : <UnavailableNote>{plan.itinerary.unavailable.hotels || "No matching hotels were returned for these dates."}</UnavailableNote>}
          </section>

          <section className="space-y-4">
            <SectionHeading icon={<MapPin className="h-5 w-5" />} title="A real-world day-by-day outline" subtitle="Attractions are deduplicated live place results. Choose final times after checking opening hours and travel time." />
            {plan.itinerary.places.length ? <div className="space-y-4">{itineraryDays.map((day, index) => {
              const fullDays = Math.max(1, itineraryDays.length - 2);
              const explorationDay = Math.max(0, index - 1);
              const startAt = Math.floor(explorationDay * plan.itinerary.places.length / fullDays);
              const endAt = Math.floor((explorationDay + 1) * plan.itinerary.places.length / fullDays);
              const isTravelDay = index === 0 || index === itineraryDays.length - 1;
              const places = isTravelDay ? [] : plan.itinerary.places.slice(startAt, endAt);
              return <div key={day} className="grid gap-4 rounded-2xl border border-white/10 bg-white/[0.025] p-5 md:grid-cols-[190px_1fr]">
                <div><p className="text-xs uppercase tracking-widest text-gold">Day {index + 1}</p><p className="mt-1 font-medium text-white">{dateLabel(day)}</p></div>
                <div className="space-y-3 text-sm text-platinum/70">
                  {index === 0 && <p>Arrival and hotel check-in day. Select the actual flight before fixing plans around arrival time.</p>}
                  {places.map(place => <p key={place.id}>Explore <a href={place.mapsUrl} target="_blank" rel="noreferrer" className="font-medium text-white underline decoration-gold/50 underline-offset-4">{place.name}</a>{place.category ? ` · ${place.category}` : ""}</p>)}
                  {index === itineraryDays.length - 1 && <p>Check out and travel to the airport. Align transfer timing with the return flight you select.</p>}
                  {!places.length && index > 0 && index < itineraryDays.length - 1 && <p>Keep this day flexible; no additional verified attraction was returned for this date.</p>}
                </div>
              </div>;
            })}</div> : <UnavailableNote>{plan.itinerary.unavailable.places || "No verified attractions were returned."}</UnavailableNote>}
            {plan.itinerary.places.length > 0 && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{plan.itinerary.places.map(place => <PlaceCard key={place.id} place={place} />)}</div>}
          </section>

          <section className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-5">
              <h2 className="flex items-center gap-2 font-serif text-xl text-white"><Compass className="h-5 w-5 text-gold" /> Preferences sent to concierge</h2>
              <dl className="mt-4 space-y-3 text-sm">
                <Preference label="Ground transport" value={plan.preferences.groundTransport} />
                <Preference label="Dining" value={plan.preferences.dining} />
                <Preference label="Beverages" value={plan.preferences.beverages} />
                <Preference label="Special requests" value={plan.preferences.specialRequests} />
              </dl>
              <p className="mt-4 text-xs text-platinum/45">These are recorded preferences for operations; they do not confirm a vehicle, meal, or cabin arrangement.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-5">
              <h2 className="flex items-center gap-2 font-serif text-xl text-white"><ShieldCheck className="h-5 w-5 text-gold" /> SkyLuxe membership</h2>
              <p className="mt-2 text-sm text-platinum/70">{cabinLabel(plan.membership.tier)} tier</p>
              {plan.membership.benefits.length ? <ul className="mt-4 space-y-2 text-sm text-platinum/70">{plan.membership.benefits.map(item => <li key={item} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-gold" />{item}</li>)}</ul> : <p className="mt-4 text-sm text-platinum/50">No membership benefits are listed for this tier.</p>}
              <p className="mt-4 text-xs text-platinum/45">Benefits shown are from the configured plan and remain subject to eligibility and provider terms.</p>
            </div>
          </section>

          <p className="text-xs text-platinum/35">Search updated {new Date(plan.itinerary.generatedAt).toLocaleString("en-IN")} · request {plan.request.id}</p>
        </>
      )}
    </div>
  );
}

function SectionHeading({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle: string }) {
  return <div className="flex items-start gap-3"><div className="mt-0.5 text-gold">{icon}</div><div><h2 className="text-2xl font-serif text-white">{title}</h2><p className="mt-1 text-sm text-platinum/50">{subtitle}</p></div></div>;
}
function SourceBadge({ label, status }: { label: string; status: string }) {
  const live = status === "live";
  return <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.025] p-4"><span className="text-sm text-platinum/75">{label}</span><span className={`text-xs uppercase tracking-wider ${live ? "text-emerald-300" : "text-amber-200"}`}>{live ? "Live results" : "Unavailable"}</span></div>;
}
function UnavailableNote({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start gap-3 rounded-xl border border-amber-300/15 bg-amber-200/[0.04] p-4 text-sm text-platinum/70"><AlertCircle className="h-4 w-4 shrink-0 text-amber-200" />{children}</div>;
}
function FlightList({ title, flights, hasRoute }: { title: string; flights: FlightOption[]; hasRoute: boolean }) {
  return <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.025] p-4"><h3 className="font-medium text-white">{title}</h3>{flights.length ? flights.map((flight, index) => <article key={`${flight.cabin}-${flight.legs.map(l => l.flightNumber).join('-')}-${index}`} className="rounded-xl border border-white/10 bg-black/20 p-4">
    <div className="flex items-start justify-between gap-3"><div><p className="font-semibold text-white">{flight.legs.map(l => l.airline).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ") || "Airline unavailable"}</p><p className="mt-1 text-xs text-platinum/55">{flight.legs.map(l => l.flightNumber).filter(Boolean).join(" · ")}</p></div><p className="text-right font-semibold text-gold">{money(flight.price, flight.currency)}<span className="block text-[10px] font-normal text-platinum/45">{cabinLabel(flight.cabin)} · one-way fare</span></p></div>
    <div className="mt-4 space-y-2">{flight.legs.map((leg, legIndex) => <div key={`${leg.flightNumber}-${legIndex}`} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-xs"><div><p className="font-medium text-white">{timeLabel(leg.departureTime)}</p><p className="text-platinum/50">{leg.departureCode || leg.departureAirport}</p></div><ArrowUpRight className="h-3.5 w-3.5 text-gold" /><div className="text-right"><p className="font-medium text-white">{timeLabel(leg.arrivalTime)}</p><p className="text-platinum/50">{leg.arrivalCode || leg.arrivalAirport}</p></div></div>)}</div>
    <p className="mt-3 flex items-center gap-2 text-xs text-platinum/45"><Clock3 className="h-3.5 w-3.5" />{flight.durationMinutes ? `${Math.floor(flight.durationMinutes / 60)}h ${flight.durationMinutes % 60}m` : "Duration unavailable"} · {flight.stops === 0 ? "Nonstop" : `${flight.stops} stop${flight.stops === 1 ? "" : "s"}`}</p>
  </article>) : <p className="rounded-xl border border-dashed border-white/10 p-5 text-sm text-platinum/50">{hasRoute ? "No verified flights were returned for this direction and cabin." : "Choose a departure city above to search this route."}</p>}</div>;
}
function HotelCard({ hotel }: { hotel: HotelOption }) {
  return <article className="flex flex-col rounded-2xl border border-white/10 bg-white/[0.025] p-5"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold text-white">{hotel.name}</p><p className="mt-1 text-xs text-platinum/50">{hotel.address || hotel.class || "Bengaluru"}</p></div>{hotel.rating && <span className="inline-flex items-center gap-1 text-sm text-gold"><Star className="h-3.5 w-3.5 fill-current" />{hotel.rating.toFixed(1)}{hotel.reviewCount ? <small className="text-platinum/40">({hotel.reviewCount})</small> : null}</span>}</div>
    {hotel.description && <p className="mt-3 line-clamp-3 text-sm text-platinum/60">{hotel.description}</p>}
    <div className="mt-4 rounded-xl bg-black/25 p-3"><p className="text-lg font-semibold text-white">{hotel.displayedRatePerNight || money(hotel.ratePerNight, hotel.currency)}<span className="ml-1 text-xs font-normal text-platinum/45">per night</span></p><p className="mt-1 text-xs text-platinum/50">Stay total: {hotel.displayedTotalStayRate || money(hotel.totalStayRate, hotel.currency)}</p></div>
    {hotel.amenities.length > 0 && <p className="mt-3 text-xs text-platinum/55">{hotel.amenities.slice(0, 5).join(" · ")}</p>}
    <div className="mt-auto pt-4">{hotel.link ? <a href={hotel.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-gold hover:text-white">View current offer <ArrowUpRight className="h-4 w-4" /></a> : <span className="text-xs text-platinum/40">Provider offer link unavailable</span>}</div>
  </article>;
}
function PlaceCard({ place }: { place: PlaceOption }) {
  return <article className="rounded-2xl border border-white/10 bg-white/[0.025] p-5"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold text-white">{place.name}</h3><p className="mt-1 text-xs text-platinum/50">{place.category || "Place"}</p></div>{place.rating && <span className="inline-flex shrink-0 items-center gap-1 text-sm text-gold"><Star className="h-3.5 w-3.5 fill-current" />{place.rating.toFixed(1)}</span>}</div>{place.address && <p className="mt-3 text-xs text-platinum/50">{place.address}</p>}{place.openState && <p className="mt-2 text-xs text-platinum/60">{place.openState}</p>}{place.description && <p className="mt-3 line-clamp-3 text-sm text-platinum/60">{place.description}</p>}<a href={place.mapsUrl} target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1 text-sm text-gold hover:text-white">Open in Maps <ArrowUpRight className="h-4 w-4" /></a></article>;
}
function Preference({ label, value }: { label: string; value: string | null }) {
  return <div className="grid grid-cols-[130px_1fr] gap-3"><dt className="text-platinum/40">{label}</dt><dd className="text-platinum/75">{value || "Not specified"}</dd></div>;
}

export default function ItineraryBuilder() {
  return <Suspense fallback={<div className="p-8 text-white">Loading trip plan…</div>}><ItineraryContent /></Suspense>;
}
