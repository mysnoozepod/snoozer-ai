"use strict";

const categoryCopy = require("../data/sleep-essentials-catalog.v1.json");
const { merchandising, essentialsCategory, productFor } = require("../shared/merchandising.mjs");
const manifest = {
  ...categoryCopy,
  catalogVersion: merchandising.revision,
  categories: categoryCopy.categories.map((category) => ({
    ...category,
    handles: merchandising.products.filter((product) => essentialsCategory(product) === category.id).map((product) => product.handle),
  })),
};
const shopify = require("./shopify");

const CATEGORY_IDS = Object.freeze(["pillows", "sheets_bedding", "protectors"]);

function clean(value) {
  return String(value || "").trim();
}

function validateManifest(document = manifest) {
  if (document?.schemaVersion !== 1 || !Array.isArray(document?.categories)) {
    throw new Error("Sleep Essentials catalog manifest is invalid.");
  }
  for (const categoryId of CATEGORY_IDS) {
    const category = document.categories.find((item) => item?.id === categoryId);
    if (!category || !Array.isArray(category.handles) || !category.handles.length) {
      throw new Error(`Sleep Essentials category ${categoryId} is incomplete.`);
    }
  }
  return document;
}

function selectApprovedAssortment(document, availableHandles = null) {
  const selectedHandles = new Set();

  return document.categories.map((category) => ({
    ...category,
    handles: category.handles.filter((rawHandle) => {
      const handle = clean(rawHandle);
      if (
        !handle ||
        selectedHandles.has(handle) ||
        (availableHandles && !availableHandles.has(handle))
      ) return false;
      selectedHandles.add(handle);
      return true;
    }),
  }));
}

async function getSleepEssentialsCatalog(input = {}, options = {}) {
  const document = validateManifest(options.manifest || manifest);
  const requested = clean(input.categoryId);
  if (requested && !document.categories.some((category) => category.id === requested)) {
    const error = new Error("Sleep Essentials category was not found.");
    error.code = "SLEEP_ESSENTIALS_CATEGORY_NOT_FOUND";
    error.statusCode = 404;
    throw error;
  }
  const handles = [...new Set(document.categories.flatMap((category) => category.handles))];
  const result = await (options.shopify || shopify).fetchProductsByHandles({
    handles,
    lite: false,
  });
  const byHandle = new Map((result.items || [])
    .filter((product) => options.manifest || productFor(product.handle)?.productGid === product.id)
    .map((product) => [product.handle, product]));
  const approvedCategories = selectApprovedAssortment(document, new Set(byHandle.keys()));
  const categories = requested
    ? approvedCategories.filter((category) => category.id === requested)
    : approvedCategories;
  return {
    catalogVersion: document.catalogVersion,
    categories: categories.map((category) => ({
      ...category,
      products: category.handles.map((handle) => byHandle.get(handle)).filter(Boolean),
      missingHandles: (document.categories.find((item) => item.id === category.id)?.handles || [])
        .filter((handle) => !byHandle.has(handle)),
    })),
    source: "shopify",
    shopifyMeta: result.meta || null,
  };
}

module.exports = {
  CATEGORY_IDS,
  getSleepEssentialsCatalog,
  selectApprovedAssortment,
  validateManifest,
};
