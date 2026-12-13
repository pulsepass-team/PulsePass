// Twin-city places with approximate map coordinates (latitude, longitude).
// Used to suggest areas, to place events on the map when the announcer hasn't dropped an exact
// pin, and to list universities. Announcers can always set the exact pin on the map.
const AREAS = {
  Islamabad: {
    "F-6": [33.7294, 73.0757],
    "F-7": [33.7215, 73.056],
    "F-8": [33.7105, 73.039],
    "F-10": [33.695, 73.014],
    "G-9": [33.687, 73.03],
    "G-11": [33.67, 72.997],
    "E-7": [33.734, 73.054],
    "Blue Area": [33.709, 73.058],
    "I-8": [33.668, 73.075],
    "H-12": [33.642, 72.99],
    "DHA Phase 2": [33.528, 73.155],
    "Bahria Enclave": [33.723, 73.201],
    "Margalla Hills": [33.741, 73.06],
    "Lake View Park": [33.713, 73.13],
    "Shakarparian": [33.693, 73.07],
  },
  Rawalpindi: {
    Saddar: [33.596, 73.053],
    "Raja Bazaar": [33.613, 73.066],
    "Satellite Town": [33.637, 73.065],
    "Bahria Town": [33.525, 73.1],
    "DHA Phase 1": [33.545, 73.13],
    Chaklala: [33.598, 73.09],
    Westridge: [33.601, 73.013],
    "Peshawar Road": [33.602, 73.028],
    "Murree Road": [33.627, 73.071],
    "Commercial Market": [33.64, 73.071],
  },
};

const UNIVERSITIES = [
  { short: "NUST", name: "National University of Sciences & Technology", city: "Islamabad", area: "H-12", lat: 33.6425, lng: 72.993 },
  { short: "QAU", name: "Quaid-i-Azam University", city: "Islamabad", area: "Margalla Hills", lat: 33.747, lng: 73.138 },
  { short: "COMSATS", name: "COMSATS University Islamabad", city: "Islamabad", area: "Chak Shahzad", lat: 33.6518, lng: 73.1566 },
  { short: "FAST", name: "FAST-NUCES Islamabad", city: "Islamabad", area: "H-11", lat: 33.656, lng: 72.988 },
  { short: "AIR", name: "Air University", city: "Islamabad", area: "E-9", lat: 33.713, lng: 73.025 },
  { short: "BAHRIA", name: "Bahria University Islamabad", city: "Islamabad", area: "E-8", lat: 33.7155, lng: 73.028 },
  { short: "IIUI", name: "International Islamic University", city: "Islamabad", area: "H-10", lat: 33.66, lng: 73.023 },
  { short: "NUML", name: "National University of Modern Languages", city: "Islamabad", area: "H-9", lat: 33.656, lng: 73.045 },
  { short: "AIOU", name: "Allama Iqbal Open University", city: "Islamabad", area: "H-8", lat: 33.671, lng: 73.067 },
  { short: "RIPHAH", name: "Riphah International University", city: "Islamabad", area: "I-14", lat: 33.632, lng: 72.968 },
  { short: "FJWU", name: "Fatima Jinnah Women University", city: "Rawalpindi", area: "The Mall", lat: 33.594, lng: 73.061 },
  { short: "ARID", name: "PMAS Arid Agriculture University", city: "Rawalpindi", area: "Murree Road", lat: 33.649, lng: 73.081 },
  { short: "RMU", name: "Rawalpindi Medical University", city: "Rawalpindi", area: "Tipu Road", lat: 33.604, lng: 73.056 },
  { short: "FURC", name: "Foundation University Rawalpindi Campus", city: "Rawalpindi", area: "Lalazar", lat: 33.565, lng: 73.077 },
];

// Best guess for an area typed by the announcer ("F-7 Markaz" -> F-7).
function guessCoords(city, area) {
  const list = AREAS[city] || {};
  const a = String(area || "").toLowerCase();
  for (const [name, c] of Object.entries(list)) if (a.startsWith(name.toLowerCase()) || a.includes(name.toLowerCase())) return c;
  return city === "Rawalpindi" ? [33.6007, 73.0679] : city === "Islamabad" ? [33.6938, 73.0652] : null;
}

module.exports = { AREAS, UNIVERSITIES, guessCoords };
