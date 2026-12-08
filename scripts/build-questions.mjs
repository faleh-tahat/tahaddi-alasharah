import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
const curl = promisify(execFile);
const load = async url => {
  const { stdout } = await curl('curl', ['-fsSL', '--retry', '2', '--max-time', '30', url]);
  const [metadata, rows] = JSON.parse(stdout);
  if (!Array.isArray(rows) || metadata.pages !== 1) throw Error(url);
  return rows;
};
const base = 'https://api.worldbank.org/v2/country/';
const locales = new Intl.DisplayNames(['ar'], { type: 'region' });
const arab = 'DZA BHR COM DJI EGY IRQ JOR KWT LBN LBY MRT MAR OMN PSE QAT SAU SOM SDN SYR TUN ARE YEM'.split(' ');
const answers = rows => rows.map(([text, aliases, note], index) => ({
  id: 'r' + (index + 1), rank: index + 1, points: (10 - index) * 10, text, aliases, ...(note ? {note} : {})
}));
const geo = 'الجغرافيا', sports = 'الرياضة', history = 'التاريخ', science = 'العلوم';
const tech = 'التكنولوجيا', nature = 'الطبيعة', economy = 'الاقتصاد', culture = 'الثقافة العامة';
const easy = 'سهل', medium = 'متوسط', hard = 'صعب';
const indicators = [
  ['arab-area','AG.SRF.TOTL.K2',geo,easy,'ما أكبر 10 دول عربية من حيث المساحة الكلية (كم²) عام 2022؟',arab],
  ['arab-pop','SP.POP.TOTL',geo,easy,'ما أكثر 10 دول عربية سكاناً عام 2022؟',arab],
  ['global-area','AG.SRF.TOTL.K2',geo,easy,'ما أكبر 10 دول أو أقاليم في المساحة الكلية (كم²) عام 2022؟'],
  ['land-area','AG.LND.TOTL.K2',geo,medium,'ما أكبر 10 دول أو أقاليم في مساحة اليابسة فقط (كم²) عام 2022؟'],
  ['population','SP.POP.TOTL',geo,easy,'ما أكبر 10 دول أو أقاليم بعدد السكان عام 2022؟'],
  ['urban','SP.URB.TOTL',geo,medium,'ما أكبر 10 دول أو أقاليم بعدد سكان المدن عام 2022؟'],
  ['rural','SP.RUR.TOTL',geo,medium,'ما أكبر 10 دول أو أقاليم بعدد سكان الريف عام 2022؟'],
  ['arab-density','EN.POP.DNST',geo,medium,'ما أعلى 10 دول عربية في عدد السكان لكل كم² من اليابسة عام 2022؟',arab],
  ['density','EN.POP.DNST',geo,hard,'ما أعلى 10 دول أو أقاليم في عدد السكان لكل كم² من اليابسة عام 2022؟'],
  ['forest','AG.LND.FRST.K2',nature,easy,'ما أكبر 10 دول أو أقاليم بمساحة الغابات (كم²) عام 2022؟'],
  ['arable','AG.LND.ARBL.HA',nature,medium,'ما أكبر 10 دول أو أقاليم بمساحة الأراضي الصالحة للزراعة (هكتار) عام 2022؟'],
  ['fresh','ER.H2O.INTR.K3',nature,hard,'ما أعلى 10 دول أو أقاليم في الموارد الداخلية المتجددة للمياه العذبة (كم³) عام 2022؟'],
  ['cereal','AG.PRD.CREL.MT',nature,medium,'ما أكبر 10 دول أو أقاليم في إنتاج الحبوب بالطن عام 2022؟'],
  ['gdp','NY.GDP.MKTP.CD',economy,easy,'ما أكبر 10 اقتصادات في الناتج المحلي الإجمالي الاسمي بالدولار عام 2022؟'],
  ['manufacturing','NV.IND.MANF.CD',economy,medium,'ما أكبر 10 اقتصادات في القيمة المضافة للتصنيع بالدولار الجاري عام 2022؟'],
  ['exports','NE.EXP.GNFS.CD',economy,medium,'ما أعلى 10 اقتصادات في قيمة صادرات السلع والخدمات بالدولار الجاري عام 2022؟'],
  ['imports','NE.IMP.GNFS.CD',economy,medium,'ما أعلى 10 اقتصادات في قيمة واردات السلع والخدمات بالدولار الجاري عام 2022؟'],
  ['broadband','IT.NET.BBND',tech,medium,'ما أعلى 10 دول أو أقاليم في عدد اشتراكات النطاق العريض الثابت عام 2022؟'],
  ['mobile','IT.CEL.SETS',tech,easy,'ما أعلى 10 دول أو أقاليم في عدد اشتراكات الهاتف المحمول عام 2022؟'],
  ['phone','IT.MLT.MAIN',tech,hard,'ما أعلى 10 دول أو أقاليم في عدد اشتراكات الهاتف الثابت عام 2022؟'],
  ['air','IS.AIR.PSGR',tech,medium,'ما أعلى 10 دول أو أقاليم في عدد الركاب المنقولين جواً على متن الشركات المسجلة لديها عام 2022؟'],
  ['container','IS.SHP.GOOD.TU',economy,hard,'ما أعلى 10 دول أو أقاليم في حركة حاويات الموانئ بوحدات العشرين قدماً عام 2022؟'],
  ['life','SP.DYN.LE00.IN',culture,hard,'ما أعلى 10 دول أو أقاليم في متوسط العمر المتوقع عند الولادة عام 2022؟']
];
const iupac = ['الاتحاد الدولي للكيمياء البحتة والتطبيقية','https://iupac.org/what-we-do/periodic-table-of-elements/'];
const ioc = ['اللجنة الأولمبية الدولية','https://www.olympics.com/ioc/celebrate-olympic-games'];
const fifa = ['أرشيف كأس العالم لدى فيفا','https://www.archives.fifa.com/fifa_world_cup'];
const nasa = ['ناسا، بعثات أبولو','https://www.nasa.gov/specials/apollo50th/missions.html'];
const manual = [
 ['elements-1','ما أول 10 عناصر في الجدول الدوري حسب العدد الذري تصاعدياً؟',science,easy,iupac,undefined,1,'الهيدروجين|H;الهيليوم|He;الليثيوم|Li;البيريليوم|Be;البورون|B;الكربون|C;النيتروجين|N;الأكسجين|O;الفلور|F;النيون|Ne'],
 ['elements-2','ما العناصر العشرة ذات الأعداد الذرية من 11 إلى 20 بالترتيب؟',science,medium,iupac,undefined,11,'الصوديوم|Na;المغنيسيوم|Mg;الألومنيوم|Al;السيليكون|Si;الفوسفور|P;الكبريت|S;الكلور|Cl;الأرغون|Ar;البوتاسيوم|K;الكالسيوم|Ca'],
 ['elements-3','ما العناصر العشرة ذات الأعداد الذرية من 21 إلى 30 بالترتيب؟',science,hard,iupac,undefined,21,'السكانديوم|Sc;التيتانيوم|Ti;الفاناديوم|V;الكروم|Cr;المنغنيز|Mn;الحديد|Fe;الكوبالت|Co;النيكل|Ni;النحاس|Cu;الزنك|Zn'],
 ['summer-early','ما المدن التي استضافت أول 10 دورات أولمبية صيفية حديثة أُقيمت فعلاً؟',history,hard,ioc,[1896,1900,1904,1908,1912,1920,1924,1928,1932,1936],0,'أثينا|Athens;باريس|Paris;سانت لويس|St. Louis;لندن|London;ستوكهولم|Stockholm;أنتويرب|Antwerp;باريس|Paris;أمستردام|Amsterdam;لوس أنجلوس|Los Angeles;برلين|Berlin'],
 ['summer-modern','ما المدن المضيفة لدورات الأولمبياد الصيفي من 1988 إلى 2024 حسب ترتيب الدورات؟',sports,easy,ioc,[1988,1992,1996,2000,2004,2008,2012,2016,2020,2024],0,'سيول|Seoul;برشلونة|Barcelona;أتلانتا|Atlanta;سيدني|Sydney;أثينا|Athens;بكين|Beijing;لندن|London;ريو دي جانيرو|Rio;طوكيو|Tokyo;باريس|Paris'],
 ['winter','ما المدن أو المناطق المستضيفة لدورات الأولمبياد الشتوي من 1988 إلى 2022 بالترتيب؟',sports,hard,ioc,[1988,1992,1994,1998,2002,2006,2010,2014,2018,2022],0,'كالغاري|Calgary;ألبرتفيل|Albertville;ليلِهامر|Lillehammer;ناغانو|Nagano;سولت ليك سيتي|Salt Lake City;تورينو|Turin;فانكوفر|Vancouver;سوتشي|Sochi;بيونغ تشانغ|PyeongChang;بكين|Beijing'],
 ['fifa-early','ما البلدان المضيفة لأول 10 نسخ من كأس العالم لكرة القدم للرجال بالترتيب؟',sports,medium,fifa,[1930,1934,1938,1950,1954,1958,1962,1966,1970,1974],0,'أوروغواي|الأوروغواي;إيطاليا|Italy;فرنسا|France;البرازيل|Brazil;سويسرا|Switzerland;السويد|Sweden;تشيلي|Chile;إنجلترا|England;المكسيك|Mexico;ألمانيا الغربية|ألمانيا الاتحادية'],
 ['fifa-modern','ما البلدان المضيفة لنسخ كأس العالم للرجال من 1986 إلى 2022 بالترتيب؟',sports,easy,fifa,[1986,1990,1994,1998,2002,2006,2010,2014,2018,2022],0,'المكسيك|Mexico;إيطاليا|Italy;الولايات المتحدة|أمريكا;فرنسا|France;كوريا الجنوبية واليابان|اليابان وكوريا الجنوبية;ألمانيا|Germany;جنوب أفريقيا|جنوب إفريقيا;البرازيل|Brazil;روسيا|Russia;قطر|Qatar'],
 ['apollo','مَن قاد بعثات أبولو المأهولة من 8 إلى 17، بترتيب الإطلاق؟',history,hard,nasa,undefined,8,'فرانك بورمان|Frank Borman;جيمس ماكديفيت|James McDivitt;توماس ستافورد|Thomas Stafford;نيل أرمسترونغ|نيل أرمسترونج;تشارلز كونراد|بيت كونراد;جيمس لوفل|جيم لوفل;آلان شيبرد|Alan Shepard;ديفيد سكوت|David Scott;جون يونغ|جون يانغ;يوجين سيرنان|Gene Cernan'],
 ['oscars','ما الأفلام التي فازت بأوسكار أفضل فيلم في الحفلات من 2015 إلى 2024 بالترتيب؟','الفن والترفيه',medium,['أكاديمية فنون وعلوم الصور المتحركة','https://awardsdatabase.oscars.org/'],[2015,2016,2017,2018,2019,2020,2021,2022,2023,2024],0,'بيردمان|Birdman;سبوتلايت|Spotlight;مونلايت|Moonlight;شكل الماء|The Shape of Water;الكتاب الأخضر|Green Book;طفيلي|Parasite;أرض الرحّل|Nomadland;كودا|CODA;كل شيء في كل مكان دفعة واحدة|Everything Everywhere All at Once;أوبنهايمر|Oppenheimer']
].map(([id,text,category,difficulty,source,years,start,list]) => ({
  id,text,category,difficulty,source:{title:source[0],url:source[1]},...(years ? {year:years.at(-1)} : {}),
  notes: years ? 'الترتيب من الأقدم إلى الأحدث. يُذكر العام أيضاً عند تكرار المدينة.' : 'الترتيب تصاعدي.',
  answers: answers(list.split(';').map((entry,i) => {
    const [label, alias] = entry.split('|');
    return [id === 'summer-early' && label === 'باريس' ? label + ' ' + years[i] : label,
      [id === 'summer-early' && label === 'باريس' ? alias + ' ' + years[i] : alias],
      years ? String(years[i]) : String(start + i)];
  }))
}));
const countries = new Map((await load(base + '?format=json&per_page=400'))
  .filter(row => row.region.value !== 'Aggregates').map(row => [row.id, row.iso2Code]));
const overrides = { US:'الولايات المتحدة', GB:'المملكة المتحدة', KR:'كوريا الجنوبية', KP:'كوريا الشمالية', RU:'روسيا', PS:'فلسطين', AE:'الإمارات العربية المتحدة', SA:'السعودية', CG:'جمهورية الكونغو', CD:'جمهورية الكونغو الديمقراطية', HK:'هونغ كونغ', MO:'ماكاو', CZ:'التشيك', CI:'ساحل العاج', CV:'الرأس الأخضر', TR:'تركيا', TL:'تيمور الشرقية', VI:'جزر العذراء الأمريكية', VA:'الفاتيكان' };
const extra = { US:'أمريكا', GB:'بريطانيا', AE:'الإمارات', SA:'المملكة العربية السعودية', EG:'جمهورية مصر العربية', DZ:'الجمهورية الجزائرية', TN:'الجمهورية التونسية', MA:'المملكة المغربية', KP:'كوريا الديموقراطية', CI:'كوت ديفوار', KR:'جمهورية كوريا' };
const output = [];
for (let i = 0; i < indicators.length; i += 5) {
  output.push(...await Promise.all(indicators.slice(i,i+5).map(async ([id,code,category,difficulty,question,subset]) => {
    const url = base + 'all/indicator/' + code + '?date=2022&format=json&per_page=400&source=2';
    const rows = (await load(url)).filter(row => typeof row.value === 'number' && countries.has(row.countryiso3code) &&
      (!subset || subset.includes(row.countryiso3code)));
    rows.sort((a,b) => b.value - a.value || a.country.value.localeCompare(b.country.value,'en'));
    if (rows.length < 10) throw Error(id);
    return {
      id,text:question,category,difficulty,year:2022,
      source:{title:'البنك الدولي، مؤشرات التنمية العالمية',url},
      notes:'الدول والأقاليم ذات البيانات المتاحة. عند تساوي القيم يكون الترتيب أبجدياً بالاسم الإنجليزي لدى المصدر.',
      answers:answers(rows.slice(0,10).map(row => {
        const iso = countries.get(row.countryiso3code);
        return [overrides[iso] ?? locales.of(iso), [row.country.value, extra[iso]].filter(Boolean), new Intl.NumberFormat('ar', {maximumSignificantDigits: 12}).format(row.value)];
      }))
    };
  })));
}
await mkdir('server/data', {recursive:true});
await writeFile('server/data/questions.json', JSON.stringify([...output, ...manual], null, 2) + '\n');
console.log('Generated ' + (output.length + manual.length) + ' questions.');
