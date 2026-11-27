"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Plane, Users, Navigation, DollarSign, Sparkles, 
  ShieldCheck, Zap, ArrowRight, ArrowLeft, RefreshCw, BarChart2 
} from "lucide-react";
import Link from "next/link";
import { getAuthToken } from "@/lib/api";
import { trackProductEvent } from "@/lib/productEvents";

interface JetSpec {
  id: string;
  slug: string;
  name: string;
  class: string;
  passengers: number;
  range: string;
  speed: string;
  hourlyRate: number;
  description: string;
  img: string;
  matchScore: number;
  reasons: string[];
  recommendationId?: string;
}

interface SuitabilityResult {
  aircraftId: string;
  aircraftName: string;
  model: string;
  model_version: string;
  model_status: string;
  dataset_type: string;
  prediction: "suitable" | "conditionally_suitable" | "unsuitable";
  class_probabilities: Record<string, number>;
  probability_interpretation: string;
  limitations: string[];
}

export default function AircraftAdvisor() {
  const [step, setStep] = useState(1);
  const [paxGroup, setPaxGroup] = useState<number | null>(null);
  const [rangeGroup, setRangeGroup] = useState<string | null>(null);
  const [budgetGroup, setBudgetGroup] = useState<string | null>(null);
  const [purposeGroup, setPurposeGroup] = useState<string | null>(null);

  const [recommendations, setRecommendations] = useState<JetSpec[]>([]);
  const [recommendationId, setRecommendationId] = useState<string | null>(null);
  const viewedRecommendationId = useRef<string | null>(null);
  const [scoringMethod, setScoringMethod] = useState("");
  const [showExperimentalMl, setShowExperimentalMl] = useState(false);
  const [mlPassengers, setMlPassengers] = useState("");
  const [mlRouteRangeKm, setMlRouteRangeKm] = useState("");
  const [mlHourlyBudget, setMlHourlyBudget] = useState("");
  const [mlResults, setMlResults] = useState<SuitabilityResult[]>([]);
  const [isScoringMl, setIsScoringMl] = useState(false);
  const [mlError, setMlError] = useState("");

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState("");

  const handleNext = async () => {
    if (step < 4) {
      setStep(step + 1);
      return;
    }

    setIsAnalyzing(true);
    setError("");
    try {
      const response = await fetch("/api/v1/jets/recommend", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
        },
        body: JSON.stringify({
          passengers: paxGroup === 4 ? 1 : paxGroup === 12 ? 5 : 13,
          range: rangeGroup,
          budget: budgetGroup,
          purpose: purposeGroup,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not analyze the fleet.");
      setRecommendations(data.recommendations || []);
      setRecommendationId(data.recommendationId || null);
      setScoringMethod(data.scoringMethod || "Recommendations are ranked from the current fleet specifications.");
      setStep(5);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recommendation service is unavailable.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleBack = () => {
    if (step > 1) {
      setStep(step - 1);
    }
  };

  const resetAdvisor = () => {
    setStep(1);
    setPaxGroup(null);
    setRangeGroup(null);
    setBudgetGroup(null);
    setPurposeGroup(null);
    setRecommendations([]);
    setRecommendationId(null);
    setScoringMethod("");
    setShowExperimentalMl(false);
    setMlPassengers("");
    setMlRouteRangeKm("");
    setMlHourlyBudget("");
    setMlResults([]);
    setMlError("");
    setError("");
  };

  const runExperimentalPredictions = async () => {
    const passengers = Number(mlPassengers);
    const requiredRangeKm = Number(mlRouteRangeKm);
    const maxHourlyBudgetUsd = mlHourlyBudget.trim() ? Number(mlHourlyBudget) : undefined;
    if (!Number.isInteger(passengers) || passengers < 1 || passengers > 100 || !Number.isFinite(requiredRangeKm) || requiredRangeKm <= 0
      || (maxHourlyBudgetUsd !== undefined && (!Number.isFinite(maxHourlyBudgetUsd) || maxHourlyBudgetUsd <= 0))) {
      setMlError("Enter the exact passenger count and route distance. Hourly budget is optional.");
      return;
    }
    if (!recommendations.length) {
      setMlError("Adjust the baseline requirements first so the model has actual fleet aircraft to evaluate.");
      return;
    }

    setIsScoringMl(true);
    setMlError("");
    setMlResults([]);
    try {
      const token = getAuthToken();
      const responseRows = await Promise.all(recommendations.map(async (jet) => {
        const response = await fetch("/api/v1/jets/suitability/predict", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            aircraftId: jet.id,
            passengers,
            requiredRangeKm,
            ...(maxHourlyBudgetUsd === undefined ? {} : { maxHourlyBudgetUsd }),
            missionType: purposeGroup === "corp" ? "corporate" : purposeGroup === "leisure" ? "leisure" : "diplomatic",
          }),
          cache: "no-store",
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.message || "The experimental model is unavailable.");
        return data as SuitabilityResult;
      }));
      setMlResults(responseRows);
    } catch (err) {
      setMlError(err instanceof Error ? err.message : "The experimental model is unavailable. Your baseline recommendations are unchanged.");
    } finally {
      setIsScoringMl(false);
    }
  };

  useEffect(() => {
    if (step !== 5 || !recommendationId || recommendations.length === 0 || viewedRecommendationId.current === recommendationId) return;
    viewedRecommendationId.current = recommendationId;
    void trackProductEvent({
      eventType: "aircraft_recommendation_viewed",
      eventId: `${recommendationId}:viewed`,
      eventProperties: {
        recommendationId,
        aircraftIds: recommendations.map((jet) => jet.id),
      },
    });
  }, [step, recommendationId, recommendations]);

  return (
    <div className="p-8 space-y-8 pb-20">
      <div>
        <h1 className="text-3xl font-serif font-bold text-white mb-2">Aircraft Fleet Advisor</h1>
        <p className="text-platinum/50 font-light text-sm">
          Describe your corporate missions or personal trips, and the SkyLuxe intelligence advisor will model the ideal aircraft configuration.
        </p>
      </div>

      <div className="max-w-4xl mx-auto">
        <AnimatePresence mode="wait">
          {step <= 4 ? (
            <motion.div
              key={`step-${step}`}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="glass-panel p-10 rounded-3xl border border-white/10 bg-onyx flex flex-col justify-between min-h-[400px]"
            >
              {/* Progress Indicator */}
              <div className="flex items-center justify-between mb-8">
                <span className="text-[10px] text-gold font-mono uppercase tracking-[0.2em]">Step {step} of 4</span>
                <div className="flex gap-2">
                  {[1, 2, 3, 4].map((i) => (
                    <div 
                      key={i} 
                      className={`h-1 w-8 rounded-full transition-all duration-300 ${
                        i <= step ? "bg-gold" : "bg-white/10"
                      }`} 
                    />
                  ))}
                </div>
              </div>

              {/* Step Contents */}
              <div className="flex-1 flex flex-col justify-center">
                {step === 1 && (
                  <div className="space-y-6">
                    <h3 className="text-2xl font-serif text-white font-medium text-center">How many passengers are expected?</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {[
                        { label: "Light Travel (1 - 4 pax)", value: 4, desc: "Sleek midsize cabins" },
                        { label: "Medium Group (5 - 12 pax)", value: 12, desc: "Spacious heavy jets" },
                        { label: "Large delegation (13 - 19+ pax)", value: 19, desc: "VIP airliners and ultra long range" }
                      ].map((item) => (
                        <button
                          key={item.value}
                          onClick={() => setPaxGroup(item.value)}
                          className={`p-6 rounded-2xl border text-left transition-all duration-200 ${
                            paxGroup === item.value 
                              ? "bg-gold/10 border-gold shadow-[0_0_20px_rgba(212,175,55,0.1)]" 
                              : "bg-white/5 border-white/10 hover:border-white/20 hover:bg-white/10"
                          }`}
                        >
                          <Users className={`w-6 h-6 mb-3 ${paxGroup === item.value ? "text-gold" : "text-platinum/40"}`} />
                          <p className="text-white font-medium text-sm">{item.label}</p>
                          <p className="text-platinum/50 text-xs mt-1 font-light">{item.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {step === 2 && (
                  <div className="space-y-6">
                    <h3 className="text-2xl font-serif text-white font-medium text-center">What is the estimated flight distance?</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {[
                        { label: "Short Hop (under 2,000 nm)", value: "short", desc: "Regional domestic charters" },
                        { label: "Continental (2,000 - 5,000 nm)", value: "mid", desc: "Cross-country and regional flights" },
                        { label: "Intercontinental (5,000+ nm)", value: "long", desc: "Ultra-long range luxury flights" }
                      ].map((item) => (
                        <button
                          key={item.value}
                          onClick={() => setRangeGroup(item.value)}
                          className={`p-6 rounded-2xl border text-left transition-all duration-200 ${
                            rangeGroup === item.value 
                              ? "bg-gold/10 border-gold shadow-[0_0_20px_rgba(212,175,55,0.1)]" 
                              : "bg-white/5 border-white/10 hover:border-white/20 hover:bg-white/10"
                          }`}
                        >
                          <Navigation className={`w-6 h-6 mb-3 ${rangeGroup === item.value ? "text-gold" : "text-platinum/40"}`} />
                          <p className="text-white font-medium text-sm">{item.label}</p>
                          <p className="text-platinum/50 text-xs mt-1 font-light">{item.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {step === 3 && (
                  <div className="space-y-6">
                    <h3 className="text-2xl font-serif text-white font-medium text-center">Select target hourly budget rate</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {[
                        { label: "Standard Executive ($5k - $9k/hr)", value: "standard", desc: "Comfortable and dependable" },
                        { label: "Premium Heavy ($10k - $15k/hr)", value: "premium", desc: "Flagship luxury experience" },
                        { label: "Presidential VIP ($16k+/hr)", value: "vip", desc: "Penthouse size & VVIP service" }
                      ].map((item) => (
                        <button
                          key={item.value}
                          onClick={() => setBudgetGroup(item.value)}
                          className={`p-6 rounded-2xl border text-left transition-all duration-200 ${
                            budgetGroup === item.value 
                              ? "bg-gold/10 border-gold shadow-[0_0_20px_rgba(212,175,55,0.1)]" 
                              : "bg-white/5 border-white/10 hover:border-white/20 hover:bg-white/10"
                          }`}
                        >
                          <DollarSign className={`w-6 h-6 mb-3 ${budgetGroup === item.value ? "text-gold" : "text-platinum/40"}`} />
                          <p className="text-white font-medium text-sm">{item.label}</p>
                          <p className="text-platinum/50 text-xs mt-1 font-light">{item.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {step === 4 && (
                  <div className="space-y-6">
                    <h3 className="text-2xl font-serif text-white font-medium text-center">What is the nature of the trip?</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {[
                        { label: "Corporate Mission", value: "corp", desc: "In-flight meetings, global connectivity" },
                        { label: "Leisure Escape", value: "leisure", desc: "Bedrooms, relaxation, family travel" },
                        { label: "Diplomatic Delegation", value: "diplomatic", desc: "Supreme security and guest accommodations" }
                      ].map((item) => (
                        <button
                          key={item.value}
                          onClick={() => setPurposeGroup(item.value)}
                          className={`p-6 rounded-2xl border text-left transition-all duration-200 ${
                            purposeGroup === item.value 
                              ? "bg-gold/10 border-gold shadow-[0_0_20px_rgba(212,175,55,0.1)]" 
                              : "bg-white/5 border-white/10 hover:border-white/20 hover:bg-white/10"
                          }`}
                        >
                          <Sparkles className={`w-6 h-6 mb-3 ${purposeGroup === item.value ? "text-gold" : "text-platinum/40"}`} />
                          <p className="text-white font-medium text-sm">{item.label}</p>
                          <p className="text-platinum/50 text-xs mt-1 font-light">{item.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <div role="status" className="mt-5 rounded-xl border border-gold/20 bg-gold/5 px-4 py-3 text-center text-sm text-platinum/70">
                  <p>Recommendations could not be loaded just now. Your selections are still here; please try again.</p>
                </div>
              )}

              {/* Navigation Controls */}
              <div className="mt-12 pt-6 border-t border-white/5 flex justify-between items-center">
                <button
                  onClick={handleBack}
                  disabled={step === 1}
                  className="px-4 py-2.5 rounded-xl border border-white/10 text-platinum/50 hover:text-white transition-colors text-xs font-semibold flex items-center gap-1.5 disabled:opacity-30 disabled:pointer-events-none"
                >
                  <ArrowLeft className="w-4 h-4" /> Back
                </button>

                <button
                  onClick={handleNext}
                  disabled={isAnalyzing ||
                    (step === 1 && !paxGroup) ||
                    (step === 2 && !rangeGroup) ||
                    (step === 3 && !budgetGroup) ||
                    (step === 4 && !purposeGroup)
                  }
                  className="px-6 py-2.5 rounded-xl bg-gold text-onyx font-bold hover:bg-gold-light transition-colors text-xs flex items-center gap-1.5 disabled:opacity-50 disabled:pointer-events-none"
                >
                  {isAnalyzing ? "Analyzing..." : step === 4 ? "Analyze Profile" : "Continue"} <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="results"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              className="space-y-8"
            >
              {scoringMethod && (
                <p className="rounded-xl border border-white/10 bg-onyx/60 px-5 py-3 text-xs text-platinum/50">
                  {scoringMethod} Aircraft availability is not confirmed by this result.
                </p>
              )}
              {/* Primary Recommended Jet */}
              {recommendations.length === 0 ? (
                <div className="glass-panel p-10 rounded-3xl border border-white/10 bg-onyx text-center">
                  <h3 className="text-xl font-serif text-white mb-2">Let’s find the closest fit</h3>
                  <p className="text-sm text-platinum/60 mb-6">No fleet aircraft matched every selected requirement. Nothing is wrong with your request; choose a trade-off and we’ll search again.</p>
                  <div className="flex flex-wrap justify-center gap-3">
                    <button onClick={() => setStep(3)} className="px-5 py-3 rounded-xl bg-gold text-onyx font-bold text-sm">Adjust hourly budget</button>
                    <button onClick={() => setStep(2)} className="px-5 py-3 rounded-xl border border-white/15 text-white font-medium text-sm hover:border-gold/50">Review distance range</button>
                    <button onClick={() => setStep(1)} className="px-5 py-3 rounded-xl border border-white/15 text-white font-medium text-sm hover:border-gold/50">Change passenger group</button>
                  </div>
                </div>
              ) : (
                <>
              {recommendations.length > 0 && (
                <div className="glass-panel rounded-3xl border border-gold/20 overflow-hidden bg-onyx shadow-[0_0_50px_rgba(212,175,55,0.05)] grid grid-cols-1 md:grid-cols-12">
                  <div className="md:col-span-5 relative min-h-[300px]">
                    <img 
                      src={recommendations[0].img} 
                      alt={recommendations[0].name} 
                      className="absolute inset-0 w-full h-full object-cover" 
                    />
                    <div className="absolute inset-0 bg-gradient-to-r from-transparent via-[#090909]/40 to-[#090909] hidden md:block" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#090909] via-transparent to-transparent md:hidden" />
                  </div>
                  <div className="md:col-span-7 p-8 md:p-10 flex flex-col justify-between">
                    <div>
                      <div className="flex justify-between items-center mb-4">
                        <span className="px-3 py-1 rounded-full bg-gold/10 border border-gold/20 text-[10px] text-gold uppercase tracking-widest font-mono">
                          {recommendations[0].class}
                        </span>
                        <div className="flex items-center gap-1.5 text-xs text-green-400 font-mono">
                          <ShieldCheck className="w-4 h-4" /> {recommendations[0].matchScore}% Fit
                        </div>
                      </div>

                      <h2 className="text-3xl font-serif font-bold text-white mb-2">{recommendations[0].name}</h2>
                      <p className="text-platinum/50 text-xs font-mono mb-4">Charter Rate: ${recommendations[0].hourlyRate.toLocaleString()} / Hour</p>
                      
                      <p className="text-white font-light text-sm leading-relaxed mb-6">
                        {recommendations[0].description}
                      </p>

                      <div className="grid grid-cols-3 gap-4 border-t border-white/5 pt-6">
                        <div>
                          <p className="text-[10px] text-platinum/40 uppercase tracking-widest font-mono">Capacity</p>
                          <p className="text-white font-medium mt-0.5">{recommendations[0].passengers} Passengers</p>
                        </div>
                        <div>
                          <p className="text-[10px] text-platinum/40 uppercase tracking-widest font-mono">Range</p>
                          <p className="text-white font-medium mt-0.5">{recommendations[0].range}</p>
                        </div>
                        <div>
                          <p className="text-[10px] text-platinum/40 uppercase tracking-widest font-mono">Max Speed</p>
                          <p className="text-white font-medium mt-0.5">{recommendations[0].speed}</p>
                        </div>
                      </div>
                    </div>
                    {recommendations[0].reasons?.length > 0 && (
                      <ul className="mt-5 space-y-2 text-xs text-platinum/60">
                        {recommendations[0].reasons.map((reason, index) => <li key={index}>• {reason}</li>)}
                      </ul>
                    )}

                    <div className="mt-8 pt-6 border-t border-white/5 flex gap-4">
                      <Link
                        href={`/fleet/${recommendations[0].slug}`}
                        className="flex-1"
                        onClick={() => {
                          if (!recommendationId) return;
                          void trackProductEvent({
                            eventType: "aircraft_recommendation_selected",
                            eventId: `${recommendationId}:selected:${recommendations[0].id}`,
                            eventProperties: {
                              recommendationId,
                              selectedAircraftId: recommendations[0].id,
                            },
                          }, true);
                        }}
                      >
                        <button className="w-full py-3.5 rounded-xl bg-gold text-onyx font-bold hover:bg-gold-light transition-colors text-sm flex items-center justify-center gap-1.5 shadow-[0_0_20px_rgba(212,175,55,0.2)]">
                          Configure & Book <ArrowRight className="w-4 h-4" />
                        </button>
                      </Link>
                      <button 
                        onClick={resetAdvisor}
                        className="px-5 rounded-xl border border-white/10 hover:bg-white/5 transition-colors text-platinum/60 hover:text-white"
                      >
                        <RefreshCw className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              </>
              )}

              <section className="glass-panel p-7 rounded-3xl border border-gold/20 bg-onyx/50">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-serif font-bold text-white">Experimental aircraft suitability</h3>
                    <p className="text-xs text-platinum/50 mt-2">Optional model comparison. Your existing fleet recommendations remain the baseline.</p>
                  </div>
                  <button type="button" onClick={() => setShowExperimentalMl((current) => !current)} className="px-4 py-2.5 rounded-xl border border-gold/30 text-gold hover:bg-gold/10 text-xs font-semibold">
                    {showExperimentalMl ? "Hide prototype" : "Try experimental model"}
                  </button>
                </div>
                {showExperimentalMl && (
                  <div className="mt-5 space-y-5">
                    <p className="rounded-xl border border-gold/20 bg-gold/5 px-4 py-3 text-xs leading-relaxed text-platinum/70">
                      Experimental ML model trained on synthetic aviation data. Predictions are not validated against real charter outcomes. They do not indicate aircraft availability, operator acceptance, flight safety, or a confirmed price.
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <label className="text-xs text-platinum/60">Exact passengers
                        <input value={mlPassengers} onChange={(event) => setMlPassengers(event.target.value)} type="number" min="1" max="100" placeholder="e.g. 8" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-3 text-white outline-none focus:border-gold/50" />
                      </label>
                      <label className="text-xs text-platinum/60">Required route range (km)
                        <input value={mlRouteRangeKm} onChange={(event) => setMlRouteRangeKm(event.target.value)} type="number" min="1" max="30000" placeholder="e.g. 4500" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-3 text-white outline-none focus:border-gold/50" />
                      </label>
                      <label className="text-xs text-platinum/60">Maximum hourly budget (USD, optional)
                        <input value={mlHourlyBudget} onChange={(event) => setMlHourlyBudget(event.target.value)} type="number" min="1" max="1000000" placeholder="Optional" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-3 text-white outline-none focus:border-gold/50" />
                      </label>
                    </div>
                    <button type="button" onClick={() => void runExperimentalPredictions()} disabled={isScoringMl || !recommendations.length} className="px-5 py-3 rounded-xl bg-gold text-onyx font-bold text-sm disabled:opacity-50">
                      {isScoringMl ? "Evaluating fleet options..." : `Evaluate ${recommendations.length} baseline aircraft`}
                    </button>
                    {mlError && <p role="status" className="text-sm text-platinum/70">{mlError}</p>}
                    {mlResults.length > 0 && (
                      <div className="space-y-3">
                        <p className="text-[10px] uppercase tracking-widest text-gold">Synthetic-test prototype outputs - not real-world confidence</p>
                        {mlResults.map((result) => (
                          <div key={result.aircraftId} className="rounded-xl border border-white/10 bg-black/20 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-white">{result.aircraftName}</span>
                              <span className="rounded-full border border-gold/20 bg-gold/5 px-3 py-1 text-xs capitalize text-gold">{result.prediction.replaceAll("_", " ")}</span>
                            </div>
                            <p className="mt-2 text-[10px] text-platinum/50">Model {result.model_version} · synthetic-data prototype · probability scores are not calibrated to real charter outcomes.</p>
                            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-platinum/70">
                              {Object.entries(result.class_probabilities).map(([label, score]) => <span key={label} className="capitalize">{label.replaceAll("_", " ")}: {(score * 100).toFixed(1)}%</span>)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Comparison Section */}
              <div className="glass-panel p-8 rounded-3xl border border-white/10 bg-onyx/40">
                <h3 className="text-lg font-serif font-bold text-white mb-2 flex items-center gap-2">
                  <BarChart2 className="w-5 h-5 text-gold" /> Fleet Matching Grid
                </h3>
                <p className="text-xs text-platinum/40 mb-6">Fit scores are compatibility estimates, not booking probabilities. Confirm aircraft availability with a charter specialist.</p>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-white/10 text-platinum/50 text-[10px] uppercase tracking-widest font-mono">
                        <th className="pb-3">Aircraft</th>
                        <th className="pb-3">Class</th>
                        <th className="pb-3">Range</th>
                        <th className="pb-3">Capacity</th>
                        <th className="pb-3">Hourly Rate</th>
                        <th className="pb-3">Fit score</th>
                        <th className="pb-3"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {recommendations.map((jet) => (
                        <tr key={jet.id} className="group hover:bg-white/[0.02] transition-colors">
                          <td className="py-4 text-white font-medium">{jet.name}</td>
                          <td className="py-4 text-platinum/60 font-light">{jet.class}</td>
                          <td className="py-4 text-white font-mono">{jet.range}</td>
                          <td className="py-4 text-platinum/60">{jet.passengers} Pax</td>
                          <td className="py-4 text-white font-mono">${jet.hourlyRate.toLocaleString()}/hr</td>
                          <td className="py-4 text-gold font-mono font-medium">{jet.matchScore}%</td>
                          <td className="py-4 text-right">
                            <Link
                              href={`/fleet/${jet.slug}`}
                              onClick={() => {
                                if (!recommendationId) return;
                                void trackProductEvent({
                                  eventType: "aircraft_recommendation_selected",
                                  eventId: `${recommendationId}:selected:${jet.id}`,
                                  eventProperties: { recommendationId, selectedAircraftId: jet.id },
                                }, true);
                              }}
                            >
                              <button className="text-xs text-gold hover:text-white transition-colors font-medium flex items-center gap-0.5 ml-auto">
                                View <ArrowRight className="w-3 h-3 transform group-hover:translate-x-0.5 transition-transform" />
                              </button>
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
