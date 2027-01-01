export type NiceClassItem = {
  classNumber: number;
  kind: "goods" | "services";
  title: string;
  examples: string;
};

export const niceClasses: NiceClassItem[] = [
  { classNumber: 1, kind: "goods", title: "Chemicals for industry, science, agriculture", examples: "Industrial chemicals, fertilizers, adhesives, unprocessed plastics" },
  { classNumber: 2, kind: "goods", title: "Paints, varnishes, lacquers, colorants", examples: "Paints, coatings, dyes, printing inks, wood preservatives" },
  { classNumber: 3, kind: "goods", title: "Cosmetics, toiletries, cleaning preparations", examples: "Soaps, perfumery, essential oils, skincare, hair lotions, detergents" },
  { classNumber: 4, kind: "goods", title: "Industrial oils, greases, fuels, candles", examples: "Lubricants, motor oils, fuels, illuminants, wicks" },
  { classNumber: 5, kind: "goods", title: "Pharmaceuticals, medical & veterinary preparations", examples: "Medicines, supplements, disinfectants, baby food, bandages" },
  { classNumber: 6, kind: "goods", title: "Common metals and their alloys, metal hardware", examples: "Metal building materials, pipes, cables, safes, locks, nails" },
  { classNumber: 7, kind: "goods", title: "Machines, machine tools, power-operated tools", examples: "Engines, agricultural machines, pumps, generators, packaging machines" },
  { classNumber: 8, kind: "goods", title: "Hand tools and implements (hand-operated)", examples: "Cutlery, razors, wrenches, hammers, gardening hand tools" },
  { classNumber: 9, kind: "goods", title: "Scientific, electrical, software & IT apparatus", examples: "Software, mobile apps, computers, electronics, cameras, solar panels, payment terminals" },
  { classNumber: 10, kind: "goods", title: "Surgical, medical, dental & veterinary apparatus", examples: "Medical instruments, diagnostic devices, prosthetics, hospital beds" },
  { classNumber: 11, kind: "goods", title: "Lighting, heating, cooling, water supply apparatus", examples: "Lamps, air conditioners, refrigerators, water purifiers, stoves" },
  { classNumber: 12, kind: "goods", title: "Vehicles; apparatus for locomotion by land, air or water", examples: "Automobiles, motorcycles, bicycles, tyres, drones, boats" },
  { classNumber: 13, kind: "goods", title: "Firearms; ammunition, explosives, fireworks", examples: "Sporting firearms, cartridges, pyrotechnics" },
  { classNumber: 14, kind: "goods", title: "Precious metals, jewellery, horological instruments", examples: "Gold, silver, rings, necklaces, watches, clocks" },
  { classNumber: 15, kind: "goods", title: "Musical instruments", examples: "Guitars, keyboards, drums, wind instruments, music stands" },
  { classNumber: 16, kind: "goods", title: "Paper, cardboard, printed matter, stationery", examples: "Books, packaging paper, office stationery, brochures, adhesives for stationery" },
  { classNumber: 17, kind: "goods", title: "Unprocessed/semi-processed rubber, plastics & insulation", examples: "Rubber hoses, packing/stopping materials, insulating tape, plastic films" },
  { classNumber: 18, kind: "goods", title: "Leather and imitations of leather, bags, luggage", examples: "Handbags, backpacks, wallets, suitcases, umbrellas, saddlery" },
  { classNumber: 19, kind: "goods", title: "Non-metallic building materials", examples: "Cement, tiles, timber, bricks, asphalt, non-metallic pipes" },
  { classNumber: 20, kind: "goods", title: "Furniture, mirrors, picture frames", examples: "Home/office furniture, mattresses, cushions, plastic containers" },
  { classNumber: 21, kind: "goods", title: "Household or kitchen utensils and containers", examples: "Cookware, glassware, bottles, brushes, combs, tableware" },
  { classNumber: 22, kind: "goods", title: "Ropes, strings, nets, tents, tarpaulins, sacks", examples: "Awnings, textile bags for bulk transport, raw fibrous textile materials" },
  { classNumber: 23, kind: "goods", title: "Yarns and threads for textile use", examples: "Cotton thread, wool yarn, synthetic sewing threads" },
  { classNumber: 24, kind: "goods", title: "Textiles and substitutes for textiles, household linen", examples: "Fabrics, bedsheets, towels, curtains, ankara/aso-oke fabrics" },
  { classNumber: 25, kind: "goods", title: "Clothing, footwear, headwear", examples: "Shirts, dresses, trousers, shoes, sneakers, caps, fashion apparel" },
  { classNumber: 26, kind: "goods", title: "Lace, embroidery, ribbons, buttons, hair ornaments", examples: "Zippers, pins, needles, artificial flowers, wigs" },
  { classNumber: 27, kind: "goods", title: "Carpets, rugs, mats and matting, wall hangings", examples: "Floor coverings, yoga mats, wallpaper (non-textile)" },
  { classNumber: 28, kind: "goods", title: "Games, toys, playthings, sporting articles", examples: "Board games, dolls, video game consoles, fitness equipment" },
  { classNumber: 29, kind: "goods", title: "Meat, fish, poultry, dairy, processed fruits & oils", examples: "Edible oils, milk, yoghurt, dried fish, canned vegetables, nuts" },
  { classNumber: 30, kind: "goods", title: "Coffee, tea, cocoa, rice, flour, bread, spices", examples: "Bakery goods, pasta, honey, sauces, snacks, seasonings" },
  { classNumber: 31, kind: "goods", title: "Raw agricultural, horticultural & forestry products", examples: "Fresh fruits, fresh vegetables, seeds, live animals, animal feed" },
  { classNumber: 32, kind: "goods", title: "Beers; non-alcoholic beverages; mineral waters; juices", examples: "Bottled water, fruit juices, soft drinks, energy drinks" },
  { classNumber: 33, kind: "goods", title: "Alcoholic beverages, except beers", examples: "Wines, spirits, liqueurs, bitters" },
  { classNumber: 34, kind: "goods", title: "Tobacco, smokers' articles, matches", examples: "Cigarettes, cigars, e-cigarettes, lighters" },
  { classNumber: 35, kind: "services", title: "Advertising, business management, retail & wholesale", examples: "E-commerce marketplaces, retail stores, marketing, business consultancy, import-export agency" },
  { classNumber: 36, kind: "services", title: "Financial, monetary, banking, insurance & real estate", examples: "Fintech payments, banking, lending, insurance, property brokerage" },
  { classNumber: 37, kind: "services", title: "Construction, installation and repair services", examples: "Building construction, plumbing, electrical repair, vehicle maintenance" },
  { classNumber: 38, kind: "services", title: "Telecommunications services", examples: "Mobile networks, internet access, broadcasting, messaging platforms" },
  { classNumber: 39, kind: "services", title: "Transport, packaging, storage and travel arrangement", examples: "Logistics, courier delivery, freight forwarding, warehousing, haulage" },
  { classNumber: 40, kind: "services", title: "Treatment of materials; custom manufacturing", examples: "Printing, tailoring, food processing, recycling, metal treatment" },
  { classNumber: 41, kind: "services", title: "Education, training, entertainment, sports & culture", examples: "Schools, online courses, events, music/film production, publishing" },
  { classNumber: 42, kind: "services", title: "Scientific, technological & software-as-a-service (SaaS)", examples: "Software development, cloud platforms, IT security, engineering, R&D" },
  { classNumber: 43, kind: "services", title: "Services for providing food and drink; temporary accommodation", examples: "Restaurants, catering, cafes, hotels, short-let accommodation" },
  { classNumber: 44, kind: "services", title: "Medical, veterinary, beauty, hygiene & agricultural services", examples: "Clinics, hospitals, pharmacies, salons, spas, farming advisory" },
  { classNumber: 45, kind: "services", title: "Legal, security & personal/social services", examples: "Legal services, IP representation, private security, compliance advisory" }
];

export function searchNiceClasses(query: string): NiceClassItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return niceClasses;
  const num = Number(q);
  return niceClasses.filter(
    item =>
      (Number.isInteger(num) && item.classNumber === num) ||
      `class ${item.classNumber}`.includes(q) ||
      item.title.toLowerCase().includes(q) ||
      item.examples.toLowerCase().includes(q) ||
      item.kind.includes(q)
  );
}
