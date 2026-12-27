// The four warning levels, and general advice for each hazard. Written in
// short plain sentences from official Indian advice, and kept in the app so
// it still opens with no network.

/** ADMS's own four levels. They are not official; the source's wording is shown beside them. */
export const LEVELS = {
  critical: { colour: "Red", name: "Severe" },
  high: { colour: "Orange", name: "High" },
  medium: { colour: "Yellow", name: "Moderate" },
  low: { colour: "Green", name: "Low" },
};

const IMD = { name: "IMD and NDMA do's and don'ts", url: "https://mausam.imd.gov.in/srinagar/img/dos_donts.pdf" };
const NDMA = { name: "NDMA", url: "https://ndma.gov.in" };

const GUIDE = {
  flood: { from: IMD, dos: ["Move to higher ground at once if water is rising. Do not wait to be told.", "Switch off electricity and gas at the mains if you can do it while dry.", "Drink only boiled or treated water."], donts: ["Do not walk or drive through moving water. Shallow water can sweep you or a car away.", "Do not touch wires or switches when wet."] },
  earthquake: { from: IMD, dos: ["If it shakes: drop, take cover under a sturdy table, and hold on.", "If outdoors, move away from buildings, trees and wires.", "Expect aftershocks. Check for gas leaks and damage once shaking stops."], donts: ["Do not run outside while it is shaking.", "Do not light a match if you smell gas or are trapped."] },
  landslide: { from: IMD, dos: ["Move out of the slide path and away from the valley below, quickly.", "Listen for cracking trees or knocking boulders.", "Tell the tehsil or district office about new cracks or muddy streams."], donts: ["Do not cross loose debris.", "Do not stop below steep slopes."] },
  heatwave: { from: IMD, dos: ["Drink water often, even when not thirsty.", "Stay out of the sun, above all from 12 to 3 pm.", "See a doctor at once if you feel faint or ill."], donts: ["Do not leave children or animals in a parked vehicle.", "Avoid heavy work outdoors at midday."] },
  cyclone: { from: NDMA, dos: ["Stay indoors with doors and windows shut, or go to a shelter if told to.", "Switch off electricity and gas at the mains.", "Keep a torch, water, food and medicines with you."], donts: ["Do not go out when the wind suddenly drops. It may be the eye, and the wind will return.", "Do not go near the sea, fallen wires or damaged buildings."] },
  tsunami: { from: NDMA, dos: ["Leave the shore for high ground or far inland now, on foot if you can.", "If you feel a strong quake at the coast, go without waiting for a warning.", "Stay away until officials say it is over. Later waves can be larger."], donts: ["Do not go to the beach to watch.", "Do not return after the first wave."] },
  avalanche: { dos: ["Stay off and out from under steep snow slopes.", "Check with the district control room before you travel.", "Keep to open roads and tell someone your route."], donts: ["Do not travel alone in the snow.", "Do not cross a slope that has just slid."] },
  fire: { dos: ["Leave early if smoke or fire is coming your way.", "Go across the wind and downhill where you can.", "Cover your nose and mouth with a damp cloth."], donts: ["Do not go back for belongings.", "Do not drive through thick smoke."] },
  volcano: { dos: ["Follow the exclusion zone and local orders.", "Stay indoors with windows shut if ash is falling.", "Cover your nose, mouth and eyes outside."], donts: ["Do not go into valleys that drain the volcano.", "Do not drive in heavy ash."] },
  drought: { dos: ["Store and reuse water.", "Follow local water-supply notices.", "Ask the agriculture office about crop advice and relief."], donts: ["Do not drink untreated water.", "Do not waste drinking water on washing vehicles."] },
  unknown: { dos: ["Follow the instructions of local authorities.", "Keep your phone charged.", "Check on neighbours who may need help."], donts: ["Do not pass on messages you cannot confirm.", "Do not go to the scene to look."] },
};

// "Severe weather" covers very different dangers, so the title decides.
const WEATHER = [
  [/fog/i, { dos: ["Put off travel if you can.", "Drive slowly with fog lamps or low beam, and keep a long gap.", "Check trains and flights before you leave."], donts: ["Do not use high beam.", "Do not stop on the road."] }],
  [/thunder|lightning|hail/i, { dos: ["Go indoors or into a closed car when you hear thunder.", "Unplug appliances and stay away from windows.", "In the open, crouch low, away from anything tall."], donts: ["Do not shelter under a tree.", "Do not touch metal, wires or water."] }],
  [/snow|cold|frost|ice|winter|blizzard/i, { from: IMD, dos: ["Stay indoors and keep travel short.", "Wear several layers and keep dry.", "Look after older people and children."], donts: ["Do not drink alcohol to keep warm. It lowers body heat.", "Do not ignore shivering or numb fingers."] }],
  [/rain|shower/i, { from: IMD, dos: ["Keep away from streams, drains and low-lying roads.", "Move valuables and papers to a higher place.", "Be ready to go to higher ground."], donts: ["Do not walk or drive through moving water.", "Do not touch fallen wires."] }],
  [/./, { dos: ["Stay indoors, away from windows.", "Tie down or bring in anything loose.", "Keep a torch and charged phone ready."], donts: ["Do not shelter under trees or hoardings.", "Do not touch fallen wires."] }],
];

/** The kinds of severe weather that have their own advice. */
export const WEATHER_KINDS = [["Fog", 0], ["Thunderstorm, lightning and hail", 1], ["Snow, cold and frost", 2], ["Heavy rain", 3], ["Wind and other weather", 4]]
  .map(([label, n]) => ({ label, guide: WEATHER[n][1] }));
export const guideOf = (type) => GUIDE[type];

export function guidanceFor(item) {
  if (item.disaster_type === "storm") return WEATHER.find(([re]) => re.test(item.title))[1];
  return GUIDE[item.disaster_type] ?? GUIDE.unknown;
}

/** Shown only for places in India. */
export const HELPLINES = [["112", "Any emergency"], ["1078", "NDMA disaster helpline"], ["108", "Ambulance"], ["101", "Fire"]];
