export interface Product {
  id: string;
  name: string;
  price: number; // cents
  color: string;
  blurb: string;
}

export const products: Product[] = [
  { id: "smoky-pine", name: "Smoky Pine", price: 1150, color: "#5b6f55", blurb: "Black tea dried over pine wood. Deep, warm and a little wild." },
  { id: "first-frost", name: "First Frost", price: 980, color: "#8fb3c2", blurb: "Peppermint and spearmint, cut on the first cold morning." },
  { id: "orchard-rooibos", name: "Orchard Rooibos", price: 890, color: "#c26a45", blurb: "Red bush tea with dried apple. No caffeine, plenty of comfort." },
  { id: "quiet-jasmine", name: "Quiet Jasmine", price: 1320, color: "#b7a659", blurb: "Green tea scented with jasmine flowers over three nights." },
];

export const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;
