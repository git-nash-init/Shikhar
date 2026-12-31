/**
 * English story text for Shikhar. Every key here must also exist in hi.ts.
 * Plain, vivid, short sentences. No emoji. Fictional valley and people only.
 */
export const en: Record<string, string> = {
  // ---------------------------------------------------------------- climbers
  'char.tara.name': 'Tara',
  'char.tara.bio':
    'Tara grew up in the foothill villages, where the terraced fields end and the snow begins. They climb because the trail teaches patience, and every pass shows them a little more of the valley.',
  'char.tara.perk': 'Balanced: steady in every kind of weather.',

  'char.dorje.name': 'Dorje',
  'char.dorje.bio':
    'Dorje has guided climbers to the high camps for twenty winters. They climb to bring their people home safely, and to show that a steady pace still reaches the top.',
  'char.dorje.perk': 'Loses warmth more slowly and has a little extra health.',

  'char.kabir.name': 'Kabir',
  'char.kabir.bio':
    'Kabir is a naturalist and photographer who carries a camera everywhere. They climb to record what lives in the high valleys before the old paths change.',
  'char.kabir.perk': 'Senses creatures from further away and tires less.',

  'char.meher.name': 'Meher',
  'char.meher.bio':
    'Meher trained as a nurse at the district hospital and joins expeditions to care for injured climbers. They climb because the pass is where help is needed most.',
  'char.meher.perk': 'All healing works better for them.',

  // ---------------------------------------------------------------- camp
  'npc.pema.name': 'Ama Pema',
  'npc.pema.role': 'Camp keeper: gear, tea and weather',
  'npc.pema.line1': 'Drink your tea before you go up. Cold hands make poor decisions.',
  'npc.pema.line2': 'The sky over the pass is clear today, but the wind will turn by noon. Dress in layers.',
  'npc.pema.line3': 'Dry clothes keep you warm. Keep the wet things near the stove, not on your back.',
  'npc.pema.line4': 'Take two flasks of tea and no more. Extra weight will slow you more than the cold.',
  'npc.pema.line5': 'Eat something small on the trail. A few bites now save you a bad hour later.',
  'npc.pema.line6': 'Fill the lantern before dark. In the snow, a steady light is worth more than your eyes.',
  'npc.pema.line7': 'Come back to camp when you are tired. The fire will still be burning.',
  'npc.pema.line8': 'Look after each other on the trail. Nobody climbs this valley alone for long.',

  'npc.tenzin.name': 'Lama Tenzin',
  'npc.tenzin.role': 'Village elder: the old trail and the lost survey',
  'npc.tenzin.line1': 'I have walked this trail longer than the bridges have stood. Most of them still stand.',
  'npc.tenzin.line2': 'The old trail follows the river for a while, then leaves it. Do not be surprised when it does.',
  'npc.tenzin.line3': 'A map shows you where the path used to be. The mountain decides where it is now.',
  'npc.tenzin.line4': 'Sit a while. The mountain will still be here when you are rested, and it does not mind waiting.',
  'npc.tenzin.line5':
    'Some of the people who climbed before us did not come back. Their names are on the wall in the village, so the valley remembers.',
  'npc.tenzin.line6': 'Respect is not the same as fear. Learn the weather, and the mountain will teach you the rest.',
  'npc.tenzin.line7':
    'Once I turned back half a day below the pass. I was not brave that day. I was wise, and I am still glad of it.',
  'npc.tenzin.line8':
    'When you reach the pass, stop and look back. The valley looks different from above, and you will want to remember it.',

  'npc.sheru.name': 'Sheru',
  'npc.sheru.role': 'Mountain dog and trail companion',
  'npc.sheru.line1': 'Sheru thumps his tail against the tent pole.',
  'npc.sheru.line2': 'Sheru shakes the snow out of his coat and sneezes on Ama Pema\'s boots.',
  'npc.sheru.line3': 'Sheru lies down by the fire with a sigh and keeps one eye open.',
  'npc.sheru.line4': 'Sheru sniffs the wind, then looks at you as if he already knows the way.',
  'npc.sheru.line5': 'Sheru turns in a circle, lies down again, and looks very pleased with himself.',
  'npc.sheru.line6': 'Sheru pricks his ears at a sound from the ridge and growls very softly.',
  'npc.sheru.line7': 'Sheru drops a stick at your feet and waits, tail wagging.',
  'npc.sheru.line8': 'Sheru leans against your leg for warmth and does not move away.',

  // ---------------------------------------------------------------- routes
  'route.route1.name': 'The Lower Valley',
  'route.route1.desc': 'Meadows, pine woods and the first snowfield: a gentle climb that teaches you the trail.',
  'route.route2.name': 'The Ruined Stair',
  'route.route2.desc':
    'Pine woods give way to the old monastery ruins, where stone guardians stand on the stairs above the snow.',
  'route.route3.name': 'The Prayer-Flag Road',
  'route.route3.desc':
    'A longer road through the valley, the ruins and the forest, with stronger creatures and sharper weather before the glacier.',
  'route.route4.name': 'The Stone Stairs',
  'route.route4.desc': 'Ruins and glacier, twice over: a hard road of stairs, crevasses and blizzards.',
  'route.route5.name': 'The Last Pass',
  'route.route5.desc':
    'The hardest climb to the pass, with two long stretches of glacier and the yeti waiting at the top.',
  'route.locked': 'Reach the pass on the previous route to open this one.',

  // ---------------------------------------------------------------- biomes
  'biome.camp.name': 'Base camp',
  'biome.valley.name': 'The valley',
  'biome.forest.name': 'The pine forest',
  'biome.ruins.name': 'The old ruins',
  'biome.glacier.name': 'The glacier',

  // ---------------------------------------------------------------- creatures
  'creature.yeti.name': 'Yeti',
  'creature.yeti.desc':
    'A huge pale shape that guards the pass shrine. It raises its arms before every swing and slams the ground, so watch for the pose, roll clear, and remember that flares do not scare it.',
  'creature.wraith.name': 'Frost wraith',
  'creature.wraith.desc':
    'A thin shape of drifting frost that rises in blizzards, lunges fast and drains both health and warmth. Keep your lantern lit, because its light holds wraiths back.',
  'creature.guardian.name': 'Stone guardian',
  'creature.guardian.desc':
    'A statue in the ruins that stays still until you take a relic or come too close. Once awake it is slow but never gives up, so think before you reach for a relic.',
  'creature.crawler.name': 'Ice crawler',
  'creature.crawler.desc':
    'A small pale creature that hunts in packs of three to five from the crevasses. Alone it is weak, so strike quickly and do not let the pack surround you.',
  'creature.leopard.name': 'Snow leopard',
  'creature.leopard.desc':
    'A silent cat that stalks you unseen, pounces once and then circles back. Watch the snow for a crouching shape, and a flare will send it running.',
  'creature.wolf.name': 'Wolf',
  'creature.wolf.desc':
    'Wolves hunt in packs of two to four and take turns, so one attacks while the others wait. Keep a rock or wall at your back, and a flare will scare the pack off.',
  'creature.bear.name': 'Bear',
  'creature.bear.desc':
    'A territorial animal that charges if you come close, but leaves you alone if you do not. If you meet one, back away slowly and give it room.',
  'creature.yak.name': 'Yak',
  'creature.yak.desc':
    'A calm, heavy animal that does no harm until it is spooked. A flare can start a stampede across the trail, so wait for the herd to pass.',

  // ---------------------------------------------------------------- causes of the run ending
  'cause.yeti': 'Caught by the yeti at the pass.',
  'cause.wraith': 'Taken by the frost wraith.',
  'cause.guardian': 'Struck down by a stone guardian.',
  'cause.crawler': 'Overwhelmed by ice crawlers.',
  'cause.leopard': 'Pounced on by a snow leopard.',
  'cause.wolf': 'Caught by the wolves.',
  'cause.bear': 'Attacked by a bear.',
  'cause.yak': 'Trampled in a yak stampede.',
  'cause.crevasse': 'Lost to a crevasse.',
  'cause.rockfall': 'Struck by falling rock.',
  'cause.avalanche': 'Buried by an avalanche.',
  'cause.thinIce': 'The ice gave way underfoot.',
  'cause.icicles': 'Struck by falling icicles.',
  'cause.ropeBridge': 'The rope bridge gave way.',
  'cause.spikeTrap': 'Caught in a spike trap.',
  'cause.riverCurrent': 'Swept away by the river.',
  'cause.cold': 'The cold overcame the climber.',
  'cause.fall': 'A fall from the high trail.',
  'cause.drowning': 'Pulled under by cold water.',
  'cause.exhaustion': 'Too tired to go on.',

  // ---------------------------------------------------------------- journal
  'journal.r1p1.title': 'The First Morning in the Valley',
  'journal.r1p1.body':
    'We reached the valley at dawn, and the river was so loud that I could not hear Gyalu when he called from the bridge. The meadows were silver with frost, and the prayer flags along the path snapped in the wind like sails. My theodolite is packed in its wooden box, wrapped twice in cloth, and my notebook is already half full of sketches. The chief surveyor thinks I am too young to be trusted with the map. I intend to change that opinion before the season ends.',
  'journal.r1p2.title': 'Pine Wood and Mist',
  'journal.r1p2.body':
    'The forest begins where the meadows stop. Pines lean over the track, and the mist sits between the trunks until noon, so the whole world shrinks to ten paces. We heard wolves on the ridge this morning. Gyalu says they are only talking to one another, the way families talk at supper. I wrote the sound down anyway and marked the ridge on my sheet. Every hill I measure feels like a small victory. By evening the mist lifted, and far above us the first snow was shining like a promise.',
  'journal.r1p3.title': 'The First Snowfield',
  'journal.r1p3.body':
    'Today I stood at the edge of the snowfield and felt the cold climb through my boots. The glacier is blue at the bottom, where the ice is old, and white higher up, where the new snow lies. We pitched camp among the boulders, with the stove set between two flat stones. The chief says we will map the pass before the autumn rains. I think we will. The only thing that troubles me is the quiet. Even the birds have stopped singing above the tree line. I am writing this by lamplight with my gloves still on.',

  'journal.r2p1.title': 'The Old Hall',
  'journal.r2p1.body':
    'The monastery above the forest has been empty for a long time. Its walls are grey with moss, and the gate hangs open on one hinge. Inside, bowls stand on the shelves, dry and clean, as if someone had only just put them down. In the old ledger the last entry is written in a careful hand, and the ink has faded to brown. Gyalu would not go past the first step. I went in alone to make my drawings. I told myself that the silence was the silence of any old building, and that there was no reason to be afraid of it.',
  'journal.r2p2.title': 'The Statues on the Stair',
  'journal.r2p2.body':
    'Stone figures line the stair, each one taller than a man, their faces worn smooth by the weather. Yesterday I measured the base of the nearest figure and marked the step beside it with chalk, so I could find the same place again. This morning the figure stood a hand\'s width from my mark, and it seemed to face the other way. I have checked my measurements three times. The chief laughed and said the frost heaves the stones. Perhaps he is right. I plan to measure again tomorrow, at dawn, before anyone else is awake.',
  'journal.r2p3.title': 'The Bridge at Dusk',
  'journal.r2p3.body':
    'We crossed the rope bridge one at a time, the planks groaning under every step. Halfway over, a rope snapped with a sound like a whip, and the whole bridge swung. I held on until my hands burned. Nobody fell. Gyalu tied the broken end with a fresh knot, and when I looked back, the knot was already tied, neatly, in a way I have never managed myself. Gyalu denies that anyone tied it. I have written it down, though I cannot say what it means. We will camp on the far side tonight, and nobody will go back for the lamp.',

  'journal.r3p1.title': 'Lights in the Blizzard',
  'journal.r3p1.body':
    'The blizzard came down the valley in the afternoon, white and roaring. We could see nothing past our own hands. Then, far up the ridge, I saw a light. It was small and yellow, and it moved slowly from left to right, like a lantern carried by someone walking. I shouted, and the wind took my voice. The chief says it was a reflection on the snow. But reflections do not walk. When the storm thinned at dusk, the ridge was dark again. I have written the time and bearing in the margin, and I will go back to look in the morning.',
  'journal.r3p2.title': 'Flags Tied in the Night',
  'journal.r3p2.body':
    'Someone has tied new prayer flags along the rope bridge. I know, because the old ones were torn last week, and I took the pieces down to keep for the children in the village. These are bright and fresh, knotted in the old way, with the ends folded back on themselves. Nobody in our party tied them. Gyalu will not talk about it, and walks past the bridge with a shoulder turned to it. I am not frightened, but I am careful now. Since then the lamp goes with us after dark, and I have stopped counting the sounds of the wind.',
  'journal.r3p3.title': 'Tracks Too Large',
  'journal.r3p3.body':
    'This morning we found tracks in the new snow beside the tent. They were half again as long as my boot, set a long stride apart. They came out of the forest and went up toward the ridge. No tracks came back. The porters did not speak while we packed. We left a full flask of tea on the stone, because I thought whoever walked there might be cold. I do not know if that was wise. I know only that I would rather be wrong about a stranger than wrong about the cold.',

  'journal.r4p1.title': 'Fewer Hands',
  'journal.r4p1.body':
    'We are fewer now. Two of the porters have gone down to the village, and the chief has begun to speak more quietly and less often. The tea is nearly finished, and the lamp oil is low. Every night the cold reaches the tent before we do. I keep the notebook inside my coat, against my chest, where the warmth is. The drawings are going well. The ruins on the stairs are clearer than I expected, and I have three good sketches of the guardians. Still, I miss the sound of voices in the evening.',
  'journal.r4p2.title': 'The Carved Bowl',
  'journal.r4p2.body':
    'In the lower hall we found a carved bowl on a shelf, polished smooth by many hands. It was beautiful, and I wanted to take it home for the survey, to show what the old people made. Gyalu said no. He said that a thing taken from a place is not always a thing given. When I reached for it, the stone figure beside the shelf made a low, grinding sound, and I had to step back. We left the bowl where it lay. I think that is what let us walk out. I am glad we listened, though it is hard to leave something so fine behind.',
  'journal.r4p3.title': 'The Crevasse Field',
  'journal.r4p3.body':
    'At the crevasse field the snow hides the cracks until you are standing on them. We roped together and went slowly, testing every step. Two of the porters turned back here. They chose it themselves, and I did not argue, because the ice had already taught me what I needed to know. We wrote their names in the book and gave them half of what was left in the flask. I hope they reached the village before dark. I hope they are warm tonight, and that someone is singing for them by a fire.',

  'journal.r5p1.title': 'The Pass Shrine',
  'journal.r5p1.body':
    'We reached the pass at last. Its small shrine is built of flat stones, stacked by many hands over many years, and many of them have a small mark scratched into the face. I added one stone of my own, then felt foolish, then did not. Whoever built this came up here too. They were tired and cold, as we are, and they wanted those who followed to know they had been here. The wind is quiet at the top. For the first time since the bridge, I am not afraid.',
  'journal.r5p2.title': 'What Stood at the Pass',
  'journal.r5p2.body':
    'Something large stood between us and the shrine. It was pale in the sun, taller than the door of any house, and its breath made clouds in the cold air. It did not come closer. We waited a long time, and so did it. Then it turned and went down the far side of the pass, slowly, the way a shepherd walks away once the flock is safe. I do not know what it was. I only know that it let us pass.',
  'journal.r5p3.title': 'Last Entry',
  'journal.r5p3.body':
    'I have finished the map. Every ridge and stair is marked, and every name I could learn is written in the margin. The survey will go on without me, and that is as it should be. I am staying a little longer on this side of the pass, where the wind is quiet and the stones are warm in the sun. Do not come looking for me with ropes and lamps. Take this book and the map down to the village instead. If you find this, the valley is kinder than it looks, and it has been kind to me. Leave the stones where they lie, and go home safely.',

  // ---------------------------------------------------------------- tips
  'tip.1': 'Watch all three meters: health, warmth and stamina each decide how long you last.',
  'tip.2': 'Health falls when a creature hits you or you touch an obstacle. At zero health the run ends.',
  'tip.3': 'Warmth falls in the cold, the wind and the wet, and falls faster in a blizzard.',
  'tip.4': 'When warmth reaches zero, your health drains slowly, so find a fire or a flask of tea.',
  'tip.5': 'Sprinting, dodging, climbing and attacking use stamina. Walking lets it return.',
  'tip.6': 'Reach the pass shrine to finish a route and unlock the next one.',
  'tip.7': 'A dodge roll gives you a brief moment of protection, so time it as an attack arrives.',
  'tip.8': 'Flares scare most creatures away for a few seconds, but bosses like the yeti resist them.',
  'tip.9': 'A flask of tea restores some warmth and a little health.',
  'tip.10': 'On the glacier, keep your lantern lit. Its light holds frost wraiths back, but it burns oil.',
  'tip.11': 'Campfires, tea and shrines restore warmth, so rest by them when you can.',
  'tip.12': 'A rope saves you from one fatal fall in each run.',
  'tip.13': 'Bears charge when you come close, but they leave you alone if you back away slowly.',
  'tip.14': 'Wolves hunt in packs of two to four and take turns, so keep a rock or wall at your back.',
  'tip.15': 'Stone guardians stay still until you take a relic or come too close, so think before you reach for one.',
  'tip.16': 'Yaks are harmless until they are spooked, so wait for the herd to pass before you cross the trail.',
  'tip.17': 'Thin ice gives a warning before it breaks, so look at the surface before you step.',
  'tip.18': 'The daily expedition is the same route for every player on the same day.',
  'tip.19': 'Stones are the only currency. Find them on the trail and spend them on upgrades at camp.',
  'tip.20': 'Once Sheru is trained at camp, he joins your runs and sniffs out items for you.',
};
