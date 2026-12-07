"use strict";

const { loadShowroomManifest } = require("./showroomManifest");
const { productFor, essentialsCategory } = require("../shared/merchandising.mjs");
const shopify = require("./shopify");
const { reconcileShowroomDisplays } = require("./showroomProductTruth");

const ESSENTIAL_CATEGORY_MAP = Object.freeze({
  pillows: { id: "pillows", label: "Pillows" },
  sheets_bedding: { id: "sheets_bedding", label: "Bedding & Sheets" },
  protectors: { id: "protectors", label: "Protectors" },
});

function clean(value) {
  return String(value || "").trim();
}

function approvedCategoryDefinitions(options = {}) {
  const core = options.showroomManifest || loadShowroomManifest();
  const activeCore = Array.isArray(core?.products)
    ? core.products.filter((product) => product?.active === true && clean(product?.handle))
    : [];

  const categories = [
    {
      id: "mattresses",
      label: "Mattresses",
      description: "Shop the mattresses available in the MySnoozePod showroom.",
      products: activeCore.filter((product) => product.catalogType === "mattress"),
    },
    {
      id: "bases",
      label: "Bases",
      description: "Compare the approved foundations and adjustable bases.",
      products: activeCore.filter((product) => product.catalogType === "base"),
    },
    {
      id: "furniture",
      label: "Furniture",
      description: "Browse furniture by its verified product options.",
      products: activeCore.filter((product) => product.catalogType === "furniture"),
    },
  ];

  for (const [id, mapped] of Object.entries(ESSENTIAL_CATEGORY_MAP)) {
    const category = options.sleepEssentialsManifest?.categories?.find((entry) => entry.id === id);
    categories.push({
      ...mapped,
      description: clean(category?.description),
      products: category ? category.handles.map((handle) => ({ handle: clean(handle) })).filter((item) => item.handle) :
        activeCore.filter((entry) => {
          const product = productFor(entry.handle);
          return product && essentialsCategory(product) === id;
        }),
    });
  }

  return categories.filter((category) => category.products.length > 0);
}

async function getShowroomCommerceCatalog(_input = {}, options = {}) {
  const core = options.showroomManifest || loadShowroomManifest();
  const categories = approvedCategoryDefinitions({ ...options, showroomManifest: core })
    .filter((category) => !options.categoryIds?.length || options.categoryIds.includes(category.id));
  const orderedHandles = [];
  const categoryByHandle = new Map();
  const metadataByHandle = new Map();

  for (const category of categories) {
    for (const product of category.products) {
      const handle = clean(product.handle);
      if (!handle || categoryByHandle.has(handle)) continue;
      orderedHandles.push(handle);
      categoryByHandle.set(handle, category);
      metadataByHandle.set(handle, product);
    }
  }

  const result = await (options.shopify || shopify).fetchProductsByHandles({
    handles: orderedHandles,
    lite: false,
    signal: options.signal,
  });
  const byHandle = new Map((result.items || []).map((product) => [clean(product?.handle), product]));
  const products = orderedHandles
    .map((handle, featuredRank) => {
      const product = byHandle.get(handle);
      if (!product) return null;
      const category = categoryByHandle.get(handle);
      const curated = metadataByHandle.get(handle) || {};
      if (curated.productGid && product.id !== curated.productGid) return null;
      return {
        ...product,
        commerceCategoryId: category.id,
        commerceCategoryLabel: category.label,
        featuredRank,
        curatedAttributes: curated.attributes || {},
      };
    })
    .filter(Boolean);

  const availableHandles = new Set(products.map((product) => product.handle));
  return {
    catalogVersion: clean(core.version) || "showroom",
    source: "shopify",
    ...(!options.categoryIds?.length ? { displayConfigurations: reconcileShowroomDisplays(products) } : {}),
    categories: categories.map((category) => ({
      id: category.id,
      label: category.label,
      description: category.description,
      handles: category.products.map((product) => clean(product.handle)).filter((handle) => availableHandles.has(handle)),
    })),
    products,
    missingHandles: orderedHandles.filter((handle) => !availableHandles.has(handle)),
    shopifyMeta: result.meta || null,
  };
}

module.exports = {
  approvedCategoryDefinitions,
  getShowroomCommerceCatalog,
};
