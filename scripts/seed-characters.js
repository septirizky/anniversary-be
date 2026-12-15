import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { Character } from '../src/models/Character.js';

const groups = [
  ['FISH', ['Clownfish', 'Blue Tang', 'Lionfish', 'Seahorse', 'Manta Ray', 'Whale Shark', 'Pufferfish', 'Moonfish', 'Butterflyfish', 'Flying Fish', 'Angelfish', 'Parrotfish', 'Sardine', 'Tuna', 'Koi', 'Goby', 'Eel', 'Grouper', 'Salmon', 'Goldfish', 'Barracuda', 'Stingray', 'Dolphinfish', 'Betta']],
  ['CRUSTACEAN', ['Blue Crab', 'Hermit Crab', 'Lobster', 'Shrimp', 'Mantis Shrimp', 'King Crab', 'Krill', 'Barnacle', 'Crayfish', 'Snow Crab', 'Fiddler Crab', 'Prawn', 'Coconut Crab', 'Decorator Crab', 'Spider Crab', 'Ghost Crab', 'Rock Lobster', 'Sand Crab', 'Spiny Lobster', 'Pea Crab', 'Yeti Crab', 'Red Crab', 'Horseshoe Crab', 'Porcelain Crab']],
  ['MOLLUSK', ['Octopus', 'Squid', 'Nautilus', 'Cuttlefish', 'Sea Slug', 'Clam', 'Oyster', 'Scallop', 'Mussel', 'Conch', 'Abalone', 'Garden Snail', 'Sea Butterfly', 'Blue Dragon', 'Flamingo Tongue', 'Moon Snail', 'Giant Clam', 'Chambered Nautilus', 'Dumbo Octopus', 'Vampire Squid', 'Sea Hare', 'Limpet', 'Whelk', 'Paper Nautilus']],
  ['OTHER', ['Sea Turtle', 'Jellyfish', 'Starfish', 'Sea Urchin', 'Sea Cucumber', 'Dolphin', 'Blue Whale', 'Seal', 'Sea Lion', 'Penguin', 'Coral', 'Sea Anemone', 'Sea Otter', 'Manatee', 'Orca', 'Sea Sponge', 'Sea Dragon', 'Walrus', 'Narwhal', 'Flamingo', 'Pelican', 'Albatross', 'Sea Snake', 'Pangolin of the Sea']],
  ['FANTASY', ['Pearl Guardian', 'Coral Wizard', 'Tide Sprite', 'Moon Jelly Spirit', 'Neptune Fox', 'Reef Dragon', 'Bubble Knight', 'Sapphire Mermaid', 'Abyssal Phoenix', 'Kelp Golem', 'Trident Cat', 'Crystal Whale', 'Tsunami Turtle', 'Starcurrent Ray', 'Lagoon Unicorn', 'Deepsea Griffin', 'Aurora Seahorse', 'Singing Shell', 'Tempest Shark', 'Rainbow Kraken', 'Sunken Treasure Crab', 'Cloudfin Dragon', 'Prism Medusa', 'Mythic Manta']],
];
// Every invitation owns one character exclusively, so the catalogue must cover all
// invitations (~700 guests). Besides the 120 base characters, each base character also
// comes in six variants ("Golden Clownfish", "Silver Clownfish", …): 120 + 720 = 840.
const VARIANT_ADJECTIVES = ['Golden', 'Silver', 'Royal', 'Midnight', 'Lucky', 'Sunny'];
const PREFIX = { FISH: 'FSH', CRUSTACEAN: 'CRU', MOLLUSK: 'MOL', OTHER: 'OTH', FANTASY: 'FAN' };
try {
  await mongoose.connect(env.MONGODB_URI);
  const documents = groups.flatMap(([category, names]) => {
    const all = [...names, ...VARIANT_ADJECTIVES.flatMap((adjective) => names.map((name) => `${adjective} ${name}`))];
    return all.map((name, index) => {
      const number = String(index + 1).padStart(3, '0');
      return { code: `${PREFIX[category]}-${number}`, name, category, assetKey: '', thumbnailKey: '', isEnabled: true };
    });
  });
  const result = await Character.bulkWrite(documents.map((document) => ({ updateOne: { filter: { code: document.code }, update: { $setOnInsert: document }, upsert: true } })), { ordered: false });
  console.info(`Character catalog ready: ${documents.length} entries (${result.upsertedCount} inserted).`);
} finally { await mongoose.disconnect(); }
