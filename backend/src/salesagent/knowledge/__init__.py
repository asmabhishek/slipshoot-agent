"""Knowledge store with versioning, retrieval and citations (FND-AI-4).

Locally the approved catalogue is a versioned JSON file; every answer cites a product ID.
"""

from salesagent.knowledge.catalogue import Catalogue, Product, Shipping, Variant

__all__ = ["Catalogue", "Product", "Shipping", "Variant"]
