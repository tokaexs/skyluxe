"""Small, document-grounded diagnostic for the current ORACLE corpus.

This is a retrieval evaluation only. It does not create training data, call an
LLM, or claim that a four-document probe set represents production traffic.
Run from ml-service with the configured ORACLE_DATABASE_URL.
"""
from __future__ import annotations

from app.knowledge.store import search_documents


# Each expected source was checked against the indexed document's actual text.
# Keep this set intentionally small and review labels whenever source documents
# are revised. These are diagnostics, not user/customer queries.
CASES = [
    {
        "query": "candidate datasets are blocked pending consent provenance labels",
        "source": "docs/AI-ML-IMPLEMENTATION-AUDIT.md",
    },
    {
        "query": "aircraft advisor recommendation training held out data heuristic fallback",
        "source": "docs/AI-ML-IMPLEMENTATION-AUDIT.md",
    },
    {
        "query": "roadmap delivery phases acceptance gates",
        "source": "docs/AI-NATIVE-ECOSYSTEM-ROADMAP.md",
    },
    {
        "query": "52 named agent roles capability catalog",
        "source": "docs/AI-NATIVE-ECOSYSTEM-ROADMAP.md",
    },
    {
        "query": "scanned PDFs need OCR which is not enabled",
        "source": "docs/ORACLE-KNOWLEDGE-SERVICE.md",
    },
    {
        "query": "document upload limit 10 MiB supported PDF DOCX TXT Markdown CSV JSON",
        "source": "docs/ORACLE-KNOWLEDGE-SERVICE.md",
    },
    {
        "query": "agent capability status support policy aircraft advisor tools",
        "source": "docs/AGENT-CAPABILITY-STATUS.md",
    },
    {
        "query": "Support Policy reads cancellation rules booking endpoint baggage undocumented source gap",
        "source": "docs/AGENT-CAPABILITY-STATUS.md",
    },
    {
        "query": "exact date 3 star hotel fare snapshots Google Flights Google Hotels Maps traveler count",
        "source": "docs/APPROVED-TRAVEL-ITINERARY.md",
    },
    {
        "query": "Embraer Praetor 600 range 4 passengers NBAA reserves",
        "source": "docs/OEM-AIRCRAFT-REFERENCE.md",
    },
    {
        "query": "Boeing Business Jet subtype not specified avoid assigning range or passenger capacity",
        "source": "docs/OEM-AIRCRAFT-REFERENCE.md",
    },
    {
        "query": "Gulfstream G700 range Mach 0.85 8 passengers 4 crew",
        "source": "docs/OEM-AIRCRAFT-REFERENCE.md",
    },
    {
        "query": "Bombardier Global 7500 theoretical range 7700 nautical miles 19 seats",
        "source": "docs/OEM-AIRCRAFT-REFERENCE.md",
    },
    {
        "query": "Dassault Falcon 8X range 6450 nm configuration passengers",
        "source": "docs/OEM-AIRCRAFT-REFERENCE.md",
    },
    {
        "query": "Challenger 650 range 6 passengers 2 crew maximum passenger capacity",
        "source": "docs/OEM-AIRCRAFT-REFERENCE.md",
    },
]


def main() -> None:
    reciprocal_ranks = []
    hits_at_3 = 0
    for case in CASES:
        results = search_documents(
            case["query"], include_admin=True, limit=5, query_vector=None
        )
        ranks = [
            rank
            for rank, result in enumerate(results, 1)
            if result["citation"]["source_key"] == case["source"]
        ]
        reciprocal_ranks.append(1 / ranks[0] if ranks else 0.0)
        hits_at_3 += int(any(rank <= 3 for rank in ranks))
        first = results[0]["citation"]["source_key"] if results else "NO_MATCH"
        relevant_rank = ranks[0] if ranks else "MISS"
        print(f"{case['query']}\n  expected={case['source']} rank={relevant_rank} first={first}")

    count = len(CASES)
    print(f"\nDiagnostic only: {count} manually authored queries; no customer data.")
    print(f"Hit@3: {hits_at_3}/{count} ({hits_at_3 / count:.3f})")
    print(f"MRR@5: {sum(reciprocal_ranks) / count:.3f}")
    print("These values describe only this probe set and are not a production quality claim.")


if __name__ == "__main__":
    main()
