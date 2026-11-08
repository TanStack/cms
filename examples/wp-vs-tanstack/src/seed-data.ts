/**
 * Seed content for the Summit Home Services site — the same pages and posts as
 * the WordPress build in ../wordpress, authored as native TanStack CMS block
 * documents. Shape: `{ [collection]: { [id]: fields } }`.
 */
import type { SeedStore } from '@tanstack/cms-core'

export const seedDocuments: SeedStore['documents'] = {
  page: {
    home: {
      title: 'Home',
      slug: 'home',
      published: true,
      blocks: [
        {
          _type: 'hero',
          badge: 'Licensed · Bonded · Insured',
          heading: 'Heating, Cooling & Plumbing Done Right',
          subheading:
            'Fast, honest service across the Front Range. Same-day appointments and upfront pricing, 24/7.',
          primaryLabel: 'Request a Free Quote',
          primaryHref: '/contact',
          secondaryLabel: 'Call (303) 555-0142',
          secondaryHref: 'tel:+13035550142',
          tone: 'navy',
          minHeight: 520,
          headingSize: 54,
        },
        {
          _type: 'statBar',
          items: [
            { icon: '⭐', emphasis: '4.9/5', label: 'from 1,200+ reviews' },
            { icon: '🕑', emphasis: '24/7', label: 'emergency service' },
            { icon: '🛠️', emphasis: '20 years', label: 'in business' },
            { icon: '✅', emphasis: 'Upfront', label: 'flat-rate pricing' },
          ],
        },
        {
          _type: 'featureGrid',
          heading: 'What We Do',
          subheading: 'One call for every system in your home.',
          columns: '3',
          surface: 'plain',
          card: true,
          items: [
            {
              icon: '❄️',
              title: 'Air Conditioning',
              body: 'Repair, tune-ups, and high-efficiency installs that keep you cool through every heat wave.',
            },
            {
              icon: '🔥',
              title: 'Heating',
              body: 'Furnace and heat-pump service, safety checks, and replacements before the first cold snap.',
            },
            {
              icon: '🚿',
              title: 'Plumbing',
              body: 'Leaks, clogs, water heaters, and repipes handled by licensed plumbers, clean and on time.',
            },
          ],
          ctaLabel: 'See all services',
          ctaHref: '/services',
        },
        {
          _type: 'featureGrid',
          heading: 'Why homeowners choose Summit',
          columns: '4',
          surface: 'soft',
          card: false,
          titleSize: 19,
          items: [
            {
              title: 'Upfront pricing',
              body: 'You approve the price before we start. No surprises on the invoice.',
            },
            {
              title: 'Same-day service',
              body: 'Book in the morning, fixed by the afternoon in most of the metro area.',
            },
            {
              title: 'Background-checked techs',
              body: 'Uniformed, drug-tested, and background-checked. We treat your home like ours.',
            },
            {
              title: '100% guarantee',
              body: "If you’re not happy with the work, we’ll make it right. In writing.",
            },
          ],
        },
        {
          _type: 'ctaBand',
          heading: "Need service today? We’re standing by.",
          buttonLabel: 'Request a Free Quote',
          buttonHref: '/contact',
          tone: 'orange',
        },
      ],
    },
    services: {
      title: 'Services',
      slug: 'services',
      published: true,
      blocks: [
        {
          _type: 'hero',
          badge: 'Heating · Cooling · Plumbing',
          heading: 'Our Services',
          subheading:
            'One trusted local team for every system in your home. Upfront pricing, licensed techs, same-day service.',
          tone: 'navy',
        },
        {
          _type: 'sectionIntro',
          align: 'center',
          heading: 'What we can do for you',
          subheading:
            'From a dripping faucet to a full system replacement, Summit handles it all across the Front Range.',
        },
        {
          _type: 'serviceSection',
          heading: '❄️ Air Conditioning',
          intro:
            'When the Front Range heat hits, you want cool air fast. We repair every brand, fine-tune aging systems, and install high-efficiency units sized right for your home.',
          surface: 'plain',
          cards: [
            {
              title: 'AC Repair',
              bullets: [
                { text: 'Diagnostics on all makes & models' },
                { text: 'Refrigerant leaks & recharge' },
                { text: 'Compressor & capacitor repair' },
                { text: 'Frozen coils & airflow fixes' },
              ],
            },
            {
              title: 'Tune-Ups',
              bullets: [
                { text: 'Spring maintenance checks' },
                { text: 'Coil cleaning & filter swaps' },
                { text: 'Thermostat calibration' },
                { text: 'Efficiency & safety report' },
              ],
            },
            {
              title: 'New Installs',
              bullets: [
                { text: 'High-efficiency central air' },
                { text: 'Ductless mini-splits' },
                { text: 'Right-sized load calculations' },
                { text: 'Financing available' },
              ],
            },
          ],
        },
        {
          _type: 'serviceSection',
          heading: '🔥 Heating',
          intro:
            "Colorado winters don’t wait. We keep furnaces and heat pumps running safely and swap out tired units before the first cold snap.",
          surface: 'soft',
          cards: [
            {
              title: 'Furnaces',
              bullets: [
                { text: 'No-heat emergency repair' },
                { text: 'Ignitor & blower replacement' },
                { text: 'High-efficiency gas furnaces' },
              ],
            },
            {
              title: 'Heat Pumps',
              bullets: [
                { text: 'Cold-climate heat pumps' },
                { text: 'Dual-fuel system setups' },
                { text: 'Rebate-qualifying installs' },
              ],
            },
            {
              title: 'Safety Inspections',
              bullets: [
                { text: 'Carbon monoxide testing' },
                { text: 'Heat exchanger inspection' },
                { text: 'Venting & gas-line checks' },
              ],
            },
          ],
        },
        {
          _type: 'serviceSection',
          heading: '🚿 Plumbing',
          intro:
            "Licensed plumbers for the jobs you can’t put off. We show up on time, protect your floors, and clean up before we leave.",
          surface: 'plain',
          cards: [
            {
              title: '💧 Leaks',
              bullets: [
                { text: 'Hidden & slab leak detection' },
                { text: 'Faucet, toilet & valve repair' },
                { text: 'Burst & frozen pipe fixes' },
              ],
            },
            {
              title: 'Drains',
              bullets: [
                { text: 'Clogged sinks & tubs' },
                { text: 'Garbage disposal service' },
                { text: 'Sewer line clearing' },
              ],
            },
            {
              title: 'Repipes',
              bullets: [
                { text: 'Whole-home repiping' },
                { text: 'PEX & copper upgrades' },
                { text: 'Old galvanized replacement' },
              ],
            },
          ],
        },
        {
          _type: 'serviceSection',
          surface: 'soft',
          bigTitles: true,
          cards: [
            {
              title: '💧 Water Heaters',
              body: 'Hot water on demand, repaired or replaced the same day.',
              bullets: [
                { text: 'Tank water heater repair & install' },
                { text: 'Tankless (on-demand) systems' },
                { text: 'Flushes, anode rods & T&P valves' },
                { text: 'Gas & electric models' },
              ],
            },
            {
              title: '🛠️ Drain Cleaning',
              body: 'Slow or stubborn drains cleared without the mess.',
              bullets: [
                { text: 'Professional drain snaking' },
                { text: 'Hydro-jetting for tough clogs' },
                { text: 'Camera sewer inspections' },
                { text: 'Root intrusion removal' },
              ],
            },
            {
              title: '✅ Indoor Air Quality',
              body: "Breathe easier in Colorado’s dry, dusty air.",
              bullets: [
                { text: 'Whole-home humidifiers' },
                { text: 'HEPA & media air filtration' },
                { text: 'UV germicidal lights' },
                { text: 'Duct cleaning & sealing' },
              ],
            },
          ],
        },
        {
          _type: 'ctaBand',
          heading: "Not sure what you need? Let’s figure it out together.",
          button2Label: 'Call (303) 555-0142',
          button2Href: 'tel:+13035550142',
          subheading:
            "Tell us what’s going on and we’ll give you an honest recommendation and an upfront price.",
          buttonLabel: 'Request a Free Quote',
          buttonHref: '/contact',
          tone: 'orange',
        },
      ],
    },
    about: {
      title: 'About',
      slug: 'about',
      published: true,
      blocks: [
        {
          _type: 'hero',
          badge: 'Family-Owned Since 2004',
          heading: 'About Summit Home Services',
          subheading:
            'Your neighbors on the Front Range for heating, cooling, and plumbing for more than 20 years.',
          tone: 'navy',
        },
        {
          _type: 'sectionIntro',
          align: 'center',
          heading: 'Our Story',
        },
        {
          _type: 'prose',
          body: "Summit Home Services started in 2004 with one truck, one technician, and a simple promise: treat every home like it’s our own and give people a straight answer on the price. Twenty-plus years later we’re still family-owned and still right here on the Front Range, but now a team of 30 technicians keeps the Denver metro warm in winter, cool in summer, and dry year-round.\n\nWe grew the old-fashioned way — one happy neighbor telling the next. No high-pressure sales, no surprise invoices, just honest work from people who live in the same communities we serve. When you call Summit, you get a real local company that answers the phone and shows up when we say we will.",
        },
        {
          _type: 'statBar',
          variant: 'panel',
          items: [
            { emphasis: '20+', label: 'years in business' },
            { emphasis: '1,200+', label: '5-star reviews' },
            { emphasis: '15', label: 'service trucks' },
            { emphasis: '30', label: 'certified technicians' },
          ],
        },
        {
          _type: 'sectionIntro',
          align: 'center',
          heading: 'Our Values',
          subheading: 'The same four things have guided us since day one.',
        },
        {
          _type: 'featureGrid',
          columns: '4',
          surface: 'plain',
          card: true,
          titleSize: 20,
          items: [
            {
              icon: '✅',
              title: 'Honesty',
              body: 'We tell you what the problem really is and what it honestly costs — before we start.',
            },
            {
              icon: '🛠️',
              title: 'Craftsmanship',
              body: 'We do it right the first time and stand behind every repair and install we make.',
            },
            {
              icon: '🤝',
              title: 'Respect',
              body: 'Shoe covers on, floors protected, mess cleaned up. We respect your home and your time.',
            },
            {
              icon: '🏔️',
              title: 'Community',
              body: 'We live here too. We sponsor local teams and take care of our neighbors, year after year.',
            },
          ],
        },
        {
          _type: 'sectionIntro',
          surface: 'soft',
          align: 'center',
          heading: 'Licensed, bonded & certified',
          subheading:
            '✅ Colorado-licensed HVAC and plumbing contractors · fully bonded & insured · NATE-certified technicians · EPA 608 refrigerant certified · background-checked and drug-tested crews.',
        },
        {
          _type: 'ctaBand',
          heading: 'Ready to work with a team you can trust?',
          buttonLabel: 'Get in Touch',
          buttonHref: '/contact',
          tone: 'orange',
        },
      ],
    },
    reviews: {
      title: 'Reviews',
      slug: 'reviews',
      published: true,
      blocks: [
        {
          _type: 'hero',
          badge: '⭐ 4.9 / 5 from 1,200+ Reviews',
          heading: 'What Our Neighbors Say',
          subheading:
            'Real reviews from real homeowners across the Denver metro and Front Range.',
          tone: 'navy',
        },
        {
          _type: 'sectionIntro',
          align: 'center',
          heading: '⭐⭐⭐⭐⭐ Rated 4.9/5',
          subheading:
            "Here’s a sample of what folks are saying about Summit Home Services.",
        },
        {
          _type: 'testimonials',
          items: [
            {
              quote:
                'Our AC died during the worst heat wave of the summer. Summit had a tech out the same afternoon and we were cool again by dinner. Upfront price, no runaround, no pressure to replace the whole unit.',
              name: '❄️ Maria G.',
              city: 'Denver',
            },
            {
              quote:
                'Woke up to a flooded basement from a burst pipe. I called at 6am and a plumber was on my doorstep within the hour. He stopped the leak, cleaned up, and walked me through everything. Lifesavers.',
              name: '💧 Darnell W.',
              city: 'Aurora',
            },
            {
              quote:
                'Our old furnace quit on the first cold night of the year. Summit replaced it with a high-efficiency unit the next day and handled the rebate paperwork for me. The house has never been warmer.',
              name: '🔥 Karen P.',
              city: 'Lakewood',
            },
            {
              quote:
                'We had a slow kitchen drain for months. Their tech hydro-jetted the whole line and showed me the camera footage of what was clogging it. Honest work and a fair price — no upsell nonsense.',
              name: '🚿 Tom R.',
              city: 'Boulder',
            },
            {
              quote:
                'Switched to Summit for our annual AC tune-up after a bad experience elsewhere. The tech was on time, professional, and actually explained what he checked. We signed up for their maintenance plan on the spot.',
              name: '❄️ Steph L.',
              city: 'Littleton',
            },
            {
              quote:
                'Our water heater was leaking all over the garage. Summit installed a tankless system and now we never run out of hot water. The crew was tidy, respectful, and finished faster than they quoted.',
              name: '💧 Alan M.',
              city: 'Arvada',
            },
          ],
        },
        {
          _type: 'ctaBand',
          heading: 'Join 1,200+ happy Front Range homeowners.',
          buttonLabel: 'Request a Free Quote',
          buttonHref: '/contact',
          tone: 'orange',
        },
      ],
    },
    contact: {
      title: 'Contact',
      slug: 'contact',
      published: true,
      blocks: [
        {
          _type: 'hero',
          badge: '🕑 24/7 Emergency Service',
          heading: 'Get in Touch',
          subheading:
            'Need service or a free quote? Reach out and a real local person will get right back to you.',
          tone: 'navy',
          minHeight: 300,
        },
        {
          _type: 'sectionIntro',
          align: 'center',
          heading: "We’re here to help",
          subheading:
            'Call us, email us, or send a message below. Same-day appointments across the Denver metro.',
        },
        {
          _type: 'contactSplit',
          heading: 'Contact Details',
          details:
            '📞 **Phone:** [(303) 555-0142](tel:+13035550142)\n\n✉️ **Email:** [service@summithome.example](mailto:service@summithome.example)\n\n📍 **Address:** 1420 Industrial Pkwy, Denver, CO 80216\n\n🕑 **Hours:** Mon–Sat, 7am–7pm\n\n🔥 **24/7 Emergency Line:** [(303) 555-0142](tel:+13035550142)',
          formTitle: 'Send Us a Message',
          formIntro:
            "Tell us what’s going on and the best way to reach you. We’ll respond fast.",
          submitLabel: 'Request a Free Quote',
        },
        {
          _type: 'ctaBand',
          heading: "Have an emergency? Don’t wait — call now.",
          buttonLabel: 'Call (303) 555-0142',
          buttonHref: 'tel:+13035550142',
          tone: 'orange',
        },
      ],
    },
    blog: {
      title: 'Blog',
      slug: 'blog',
      published: true,
      blocks: [
        {
          _type: 'hero',
          heading: 'From the Summit Blog',
          subheading:
            'Practical heating, cooling, and plumbing tips from the Front Range team you trust.',
          tone: 'navy',
        },
      ],
    },
  },
  post: {
    'furnace-wont-turn-on': {
      title: "Furnace Won’t Turn On? 5 Things to Check First",
      slug: 'furnace-wont-turn-on',
      excerpt:
        'Before you panic or pay for a service call, run through these five quick furnace checks. More often than not, the fix is something simple you can handle yourself.',
      author: 'Summit Home Services',
      category: 'hvac-tips',
      publishedAt: '2026-10-14',
      published: true,
      body: "There’s nothing worse than waking up to a cold house on a Front Range winter morning. Before you panic — or pay for a service call you might not need — run through these five quick checks. More often than not, the fix is something simple you can handle yourself in a couple of minutes.\n\n## 1. Check the thermostat\n\nIt sounds obvious, but start here. Make sure the thermostat is set to **Heat** (not \"Cool\" or \"Off\") and that the target temperature is set a few degrees above the current room temperature. If it’s a digital model, dead or low batteries are a surprisingly common culprit — swap them out and see if the furnace kicks on. Also double-check that no one bumped the schedule or a \"hold\" setting.\n\n## 2. Check the power and breaker\n\nYour furnace needs electricity even if it runs on gas. Head to your electrical panel and look for a tripped breaker labeled for the furnace or HVAC. If one has flipped, switch it fully off and then back on. If it trips again right away, stop — that’s a sign of an electrical problem that needs a professional, not a repeated reset.\n\n## 3. Check the furnace switch\n\nMost furnaces have a standard light-switch nearby — often on or next to the unit itself at the top of a basement staircase. It looks just like a regular wall switch, so it’s easy for a family member (or a curious kid) to flip it off by accident. Make sure it’s in the ON position. While you’re there, confirm the furnace door panel is fully seated, since a loose panel can trip a safety switch that keeps the unit from firing.\n\n## 4. Check the air filter\n\nA clogged filter restricts airflow, and a badly restricted furnace can overheat and shut itself down as a safety measure. If your filter is gray and caked with dust, replace it with a fresh one. In our dry, dusty climate we recommend checking filters every month and swapping them at least every 90 days. This one simple habit prevents a huge share of no-heat calls.\n\n## 5. Check the pilot light or ignition\n\nOlder furnaces have a standing pilot light. If it’s out, follow the relighting instructions printed on the unit — and if it won’t stay lit, you may have a bad thermocouple. Newer furnaces use electronic ignition instead; if you hear it clicking but it never catches, the ignitor may be worn out. If you ever smell gas, leave the house and call us right away — don’t troubleshoot a gas smell yourself.\n\n## Still no heat?\n\nRan through all five and still no heat? That’s where we come in. Our technicians diagnose furnace problems quickly, give you an upfront price before any work starts, and get your home warm again — often the same day. [Schedule furnace service](/contact) or call us at (303) 555-0142.",
    },
    'lower-summer-cooling-bills': {
      title: '7 Ways to Lower Your Summer Cooling Bills',
      slug: 'lower-summer-cooling-bills',
      excerpt:
        'Front Range summers push your AC hard. A few smart habits can shave real money off your cooling bill — here are seven changes our technicians recommend.',
      author: 'Summit Home Services',
      category: 'seasonal',
      publishedAt: '2026-09-02',
      published: true,
      body: "Front Range summers can swing from mild mornings to scorching afternoons, and your AC works hard to keep up. The good news: a few smart habits can shave real money off your cooling bill without leaving you sweating. Here are seven changes our technicians recommend to Denver-metro homeowners.\n\n## 1. Change your air filter monthly\n\nA dirty filter forces your AC to run longer and harder to move the same amount of air. In our dusty climate, checking it monthly and replacing it every 60 to 90 days is the single easiest way to keep efficiency up and energy use down.\n\n## 2. Use a smart or programmable thermostat\n\nLet the house warm up a few degrees while you’re at work and cool it back down before you get home. Setting your thermostat just 7 to 10 degrees higher for eight hours a day can meaningfully cut cooling costs over a season — a smart thermostat handles it automatically.\n\n## 3. Close blinds during peak sun\n\nColorado gets intense, high-altitude sun. South- and west-facing windows can pour heat into your home all afternoon. Keeping blinds or curtains closed during the hottest part of the day takes a surprising load off your air conditioner.\n\n## 4. Run ceiling fans the right way\n\nFans don’t cool the air, they cool you — so the wind-chill effect lets you raise the thermostat a few degrees and feel just as comfortable. Set them to spin counter-clockwise in summer, and turn them off when you leave the room to avoid wasting power.\n\n## 5. Seal leaks around doors and windows\n\nCool air escaping through gaps is money out the window — literally. Fresh weatherstripping and a bead of caulk around leaky frames are cheap, and they keep the air you paid to cool inside where it belongs.\n\n## 6. Cook and run appliances smartly\n\nYour oven, dryer, and dishwasher throw off a lot of heat. On hot days, grill outside or cook in the cooler evening hours, and run heat-generating appliances after sundown so your AC isn’t fighting them during peak heat.\n\n## 7. Get a professional AC tune-up\n\nA well-maintained system can run far more efficiently than a neglected one. During a tune-up we clean the coils, check the refrigerant charge, and catch small problems before they become expensive breakdowns — so your AC uses less energy all summer long.\n\n## Beat the heat\n\nPut even a few of these into practice and you’ll likely notice the difference on your next bill. Want to squeeze the most out of your system? Let us tune it up before the heat really kicks in. [Schedule a tune-up](/contact) or call us at (303) 555-0142.",
    },
    'signs-you-need-a-new-water-heater': {
      title: '6 Signs You Need a New Water Heater',
      slug: 'signs-you-need-a-new-water-heater',
      excerpt:
        'A water heater rarely fails without warning. Catching these six red flags early lets you replace the unit on your schedule — not after a cold shower or a flooded utility room.',
      author: 'Summit Home Services',
      category: 'plumbing',
      publishedAt: '2026-08-19',
      published: true,
      body: "A water heater rarely fails without warning. Most give you plenty of clues that the end is near — if you know what to look for. Catching these signs early lets you replace the unit on your schedule instead of waking up to a cold shower or a flooded utility room. Here are six red flags our plumbers tell Front Range homeowners to watch for.\n\n## 1. It’s more than 10 years old\n\nMost tank water heaters last 8 to 12 years. Check the manufacture date on the label — if yours is past the decade mark, it’s living on borrowed time. Replacing it proactively is far cheaper and less stressful than dealing with a sudden failure and the water damage that can come with it.\n\n## 2. The hot water looks rusty\n\nIf rusty or brown water comes out of your hot taps — but your cold water runs clear — the inside of the tank is likely corroding. Once rust takes hold inside the tank, a leak usually isn’t far behind, and there’s no repairing it at that point.\n\n## 3. You hear rumbling or popping\n\nOver the years, sediment builds up and hardens on the bottom of the tank. When the burner heats that layer, you’ll hear rumbling, popping, or banging. That sediment makes the unit work harder, run less efficiently, and wear out faster — a clear sign it’s near the end.\n\n## 4. You’re running out of hot water\n\nIf showers turn cold faster than they used to, or the first person up gets all the hot water, the tank’s capacity is effectively shrinking — usually from sediment buildup or a failing heating element. When the hot water just can’t keep up with your household anymore, replacement is often the smart move.\n\n## 5. There’s water around the base\n\nPuddles or dampness around the bottom of the tank point to a crack or leak in the tank itself. As metal heats and cools, small fractures form and widen. A leaking tank can’t be patched — and the longer you wait, the higher the risk of a messy, damaging failure.\n\n## 6. Repairs are piling up\n\nA one-time fix is normal, but if you’re calling for repairs every few months, those costs add up fast. At some point it makes more sense to put that money toward a new, efficient unit — and a modern tankless system can give you endless hot water and lower energy bills on top of it.\n\n## Time for a new water heater?\n\nSpotting one or two of these signs? Don’t wait for a cold shower or a flooded basement to force the decision. We’ll inspect your current unit, walk you through tank and tankless options, and give you an honest, upfront recommendation. [Get a free estimate](/contact) or call us at (303) 555-0142.",
    },
  },
}
