"""Knowledge store with versioning, retrieval and citations (FND-AI-4).

Locally the approved catalogue is a versioned JSON file; every answer cites a product ID.
"""

from salesagent.knowledge.catalogue import Catalogue, Product, Shipping, Variant
from salesagent.knowledge.profile import (
    SCHEMA,
    BusinessProfile,
    ProfileConflict,
    ProfileError,
    ProfileStore,
    profile_warnings,
)

__all__ = [
    "SCHEMA",
    "BusinessProfile",
    "Catalogue",
    "Product",
    "ProfileConflict",
    "ProfileError",
    "ProfileStore",
    "Shipping",
    "Variant",
    "profile_warnings",
]
