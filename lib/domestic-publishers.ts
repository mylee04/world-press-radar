// Grouped by primary editorial coverage, not by publisher HQ or article subject.
// The list is curated. A pasted tender list can never add a fetch target.
export const regions = ['전국', '서울', '인천', '경기', '강원', '대전', '세종', '충북', '충남', '광주', '전북', '전남', '대구', '경북', '부산', '울산', '경남', '제주'] as const;
export type Region = typeof regions[number];
export type Feed = {
  source: string; url: string; kind: 'rss'|'sitemap'|'html'; articleHost: string; localTime: boolean;
};
export type Publisher = Feed & {region:Region};

function rss(source:string, url:string, articleHost=new URL(url).hostname): Feed {
  return {source,url,kind:'rss',articleHost,localTime:false};
}

function sitemap(source:string,url:string): Feed {
  return {...rss(source,url),kind:'sitemap'};
}

function headlines(source:string,url:string): Feed {
  return {...rss(source,url),kind:'html',localTime:true};
}

export function feedLabel(feed:Feed) {
  return {rss:'RSS',sitemap:'뉴스 사이트맵',html:'기사 목록'}[feed.kind];
}

// Some publishers use bare YYYY-MM-DD HH:mm:ss values for Korean local time.
function localRss(source:string,host:string,path='/rss/allArticle.xml',articleHost=host): Feed {
  return {...rss(source,'https://'+host+path,articleHost),localTime:true};
}

const catalogue: Record<Region,Feed[]> = {
  전국: [
    sitemap('JTBC', 'https://news.jtbc.co.kr/sitemaps/latest-articles'),
    sitemap('KBS', 'https://news.kbs.co.kr/sitemap/recentNewsList.xml'),
    rss('MBN', 'https://www.mbn.co.kr/rss/'),
    rss('SBS', 'https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=03&plink=RSSREADER'),
    sitemap('THE FACT', 'https://m.tf.co.kr/list/sitemap'),
    sitemap('YTN', 'https://www.ytn.co.kr/sitemap/sitemap0.xml'),
    sitemap('경향신문', 'https://www.khan.co.kr/sitemap/latest-articles.xml'),
    rss('국민일보', 'https://www.kmib.co.kr/rss/data/kmibRssAll.xml'),
    localRss('국제뉴스', 'www.gukjenews.com'),
    rss('글로벌에픽', 'https://www.globalepic.co.kr/rss_xml.php'),
    localRss('내외일보', 'www.naewoeilbo.com'),
    rss('뉴스토마토', 'https://www.newstomato.com/rss/'),
    headlines('뉴스핌', 'https://www.newspim.com/news/lists?category_cd=1'),
    rss('뉴시스', 'https://www.newsis.com/RSS/sokbo.xml'),
    localRss('대한투데이', 'www.dhtoday.com'),
    rss('동아일보', 'https://rss.donga.com/total.xml', 'www.donga.com'),
    rss('디지털타임스', 'https://www.dt.co.kr/rss/google/latest'),
    rss('매일경제', 'https://www.mk.co.kr/rss/50400012/'),
    rss('매일일보', 'https://www.m-i.kr/rss/allArticle.xml'),
    sitemap('머니투데이', 'https://www.mt.co.kr/sitemap/latest.xml'),
    rss('메트로', 'https://www.metroseoul.co.kr/news/rss'),
    sitemap('문화일보', 'https://www.munhwa.com/sitemap/latest-articles'),
    localRss('미디어오늘', 'www.mediatoday.co.kr'),
    sitemap('브릿지경제', 'https://www.viva100.com/sitemap.xml'),
    localRss('산경일보', 'www.sankyungilbo.com'),
    localRss('새한일보', 'www.shilbo.kr'),
    rss('서울경제', 'https://www.sedaily.com/RSS/NewsAll'),
    rss('서울신문', 'https://www.seoul.co.kr/xml/rss/rss_top.xml'),
    localRss('서울일보', 'www.seoulilbo.com'),
    rss('세계일보', 'https://www.segye.com/Articles/RSSList/segye_recent.xml'),
    rss('세계타임즈', 'https://www.thesegye.com/news/rss.php'),
    rss('시대신문', 'https://www.sidae.com/rss/moneyweek_news.xml'),
    headlines('시대일보', 'https://m.sidaeilbo.co.kr/b.html'),
    headlines('시사일보', 'https://m.koreasisailbo.com/b.html'),
    localRss('신아일보', 'www.shinailbo.co.kr'),
    rss('아시아경제', 'https://view.asiae.co.kr/rss/all.htm'),
    localRss('아시아뉴스통신', 'www.anewsa.com', '/asianews_rss.php'),
    localRss('아시아일보', 'www.asiailbo.co.kr', '/xml/?act=rss'),
    sitemap('아시아타임즈', 'https://www.asiatime.co.kr/sitemap2.xml'),
    sitemap('아시아투데이', 'https://www.asiatoday.co.kr/news_sitemap.xml'),
    rss('아주경제', 'https://rss.ajunews.com/sokbo.xml', 'www.ajunews.com'),
    headlines('에너지경제', 'https://www.ekn.kr/web/newsTotalList.php'),
    rss('오마이뉴스', 'https://rss.ohmynews.com/rss/ohmynews.xml', 'www.ohmynews.com'),
    localRss('이뉴스투데이', 'www.enewstoday.co.kr'),
    rss('이데일리', 'https://rss.edaily.co.kr/edaily_news.xml', 'www.edaily.co.kr'),
    localRss('일간투데이', 'www.dtoday.co.kr'),
    localRss('일요서울i', 'www.ilyoseoul.co.kr'),
    localRss('전국매일신문', 'www.jeonmae.co.kr'),
    sitemap('조선일보', 'https://www.chosun.com/arc/outboundfeeds/news-sitemap/?outputType=xml'),
    sitemap('중앙일보', 'https://www.joongang.co.kr/sitemap/latest-articles'),
    sitemap('채널A', 'https://ichannela.com/sitemap/news-sitemap.do'),
    localRss('천지일보', 'www.newscj.com'),
    rss('파이낸셜뉴스', 'https://www.fnnews.com/rss/r20/fn_realnews_all.xml'),
    localRss('프레시안', 'www.pressian.com', '/api/v3/site/rss/news'),
    sitemap('한겨레', 'https://www.hani.co.kr/sitemap/latest-articles'),
    rss('한국경제', 'https://www.hankyung.com/feed/economy'),
    sitemap('한국경제TV', 'https://www.wowtv.co.kr/sitemaps/news.xml'),
    sitemap('한국일보', 'https://www.hankookilbo.com/sitemap/latest-articles'),
    localRss('헤럴드경제', 'biz.heraldcorp.com', '/rss/google/newsAll'),
  ],
  서울: [
    localRss('서울매일', 'www.smaeil.com'),
    localRss('서울자치신문', 'www.onseoul.net'),
    localRss('서울포커스신문', 'www.seoulfocus.kr'),
    localRss('성동저널', 'www.seongdongnews.com'),
    localRss('송파타임즈', 'www.songpatimes.com'),
    rss('시민일보', 'https://www.siminilbo.co.kr/news/rss.php', 'siminilbo.co.kr'),
    localRss('시정일보', 'www.sijung.co.kr'),
  ],
  인천: [
    localRss('OBS', 'www.obsnews.co.kr'),
    localRss('경도신문', 'www.kyungdosinmoon.com'),
    sitemap('경인방송', 'https://news.ifm.kr/sitemap.xml'),
    sitemap('기호일보', 'https://www.kihoilbo.co.kr/sitemap.xml'),
    localRss('인천in', 'www.incheonin.com'),
    localRss('인천뉴스', 'www.incheonnews.com'),
    localRss('인천신문', 'www.incheonnewspaper.com'),
    localRss('인천일보', 'www.incheonilbo.com'),
    localRss('인천투데이', 'www.incheontoday.com'),
  ],
  경기: [
    localRss('경기&뉴스', 'www.ggnnews.com'),
    rss('경기뉴스탑', 'https://www.bgchang.co.kr/rss_view.php'),
    localRss('경기도민일보', 'www.kgdm.co.kr'),
    localRss('경기매일', 'www.kgmail.kr'),
    localRss('경기시사투데이', 'www.yitoday.com'),
    localRss('경기신문', 'www.kgnews.co.kr', '/data/rss/news.xml'),
    rss('경기인뉴스', 'https://gginews.kr/rss_view.php'),
    localRss('경기인저널', 'www.gijn.kr'),
    sitemap('경기일보', 'https://www.kyeonggi.com/sitemap.xml'),
    localRss('경기종합신문', 'www.gyunggijh.co.kr'),
    localRss('경기타임스', 'www.ggtimes.co.kr'),
    localRss('경인경제', 'www.gnewsbiz.com'),
    localRss('경인매일', 'www.kmaeil.com'),
    sitemap('경인일보', 'https://www.kyeongin.com/sitemap/latest-articles'),
    localRss('경인종합일보', 'www.jonghapnews.com'),
    headlines('경인투데이뉴스', 'https://m.ktin.net/b.html'),
    localRss('고양신문', 'www.mygoyang.com'),
    localRss('광교신문', 'www.kgnews.net'),
    localRss('김포신문', 'www.igimpo.com'),
    rss('뉴스S', 'https://news-s.kr/rss/allArticle.xml'),
    localRss('동방일보', 'www.dongbangilbo.co.kr'),
    headlines('문화매일', 'https://m.dailyculture.kr/b.html'),
    localRss('부천신문', 'www.bucheonnews.net'),
    localRss('수도일보', 'www.soodoilbo.com'),
    localRss('안산타임스', 'www.ansantimes.co.kr'),
    localRss('여주신문', 'www.yeojunews.co.kr'),
    localRss('용인시민신문', 'www.yongin21.co.kr'),
    localRss('용인신문', 'www.yonginilbo.com', '/data/rss/news.xml'),
    localRss('일간경기', 'www.1gan.co.kr'),
    localRss('전국도민일보', 'www.dmilbo.com'),
    localRss('중부일보', 'www.joongboo.com'),
    rss('중앙신문', 'https://www.jasm.co.kr/rss/latest.xml'),
    localRss('투데이안산', 'www.todayansan.co.kr'),
    localRss('파주타임스', 'www.pajutimes.com'),
    localRss('평택시민신문', 'www.pttimes.com'),
  ],
  강원: [
    localRss('강원도민일보', 'www.kado.net'),
    localRss('강원신문', 'www.gwnews.org'),
    localRss('강원지방신문', 'www.gwunion.co.kr'),
    localRss('원주신문', 'www.iwjnews.com'),
    localRss('원주투데이', 'www.wonjutoday.co.kr'),
  ],
  대전: [
    localRss('굿모닝충청', 'www.goodmorningcc.com'),
    localRss('금강일보', 'www.ggilbo.com'),
    localRss('뉴스밴드', 'www.newsband.kr'),
    localRss('뉴스티앤티', 'www.newstnt.com'),
    localRss('대전뉴스', 'www.daejeonnews.kr'),
    localRss('대전시티저널', 'www.gocj.net'),
    localRss('대전일보', 'www.daejonilbo.com'),
    localRss('대전투데이', 'www.daejeontoday.com'),
    localRss('디트NEWS24', 'www.dtnews24.com'),
    localRss('중도일보', 'www.joongdo.co.kr', '/main/webdata/rss/N05.xml'),
    localRss('충남일보', 'www.chungnamilbo.co.kr'),
    localRss('충청뉴스', 'www.ccnnews.co.kr'),
    localRss('충청신문', 'www.dailycc.net'),
    localRss('충청투데이', 'www.cctoday.co.kr'),
  ],
  세종: [
    localRss('세종시민일보', 'www.sejongyeonhap.co.kr'),
    localRss('세종의소리', 'www.sjsori.com'),
    localRss('세종포스트', 'www.sjpost.co.kr'),
    localRss('이세종경제', 'www.e-sejong.co.kr'),
  ],
  충북: [
    localRss('동양일보', 'www.dynews.co.kr'),
    localRss('세종경제뉴스', 'www.seenews365.com'),
    localRss('옥천신문', 'www.okinews.com'),
    localRss('음성신문', 'www.usnews.co.kr'),
    localRss('중부매일', 'www.jbnews.com'),
    localRss('청주일보', 'www.cj-ilbo.com'),
    localRss('충북뉴스', 'www.cbnews.kr'),
    localRss('충북인뉴스', 'www.cbinews.co.kr'),
    localRss('충북일보', 'www.inews365.com', '/data/rss/news.xml'),
    localRss('충청리뷰', 'www.ccreview.co.kr'),
    localRss('충청매일', 'www.ccdn.co.kr'),
    localRss('충청일보', 'www.ccdailynews.com'),
    localRss('충청타임즈', 'www.cctimes.kr'),
  ],
  충남: [
    localRss('sbn뉴스', 'www.sbnnews.co.kr', '/data/rss/news.xml'),
    localRss('뉴스서천', 'www.newssc.co.kr'),
    localRss('당진시대', 'www.djtimes.co.kr'),
    localRss('당진신문', 'www.idjnews.kr'),
    localRss('무한정보', 'www.yesm.kr'),
    localRss('백제뉴스', 'www.ebaekje.co.kr'),
    localRss('보령뉴스', 'www.boryeongnews.com'),
    localRss('서산시대', 'www.sstimes.kr'),
    localRss('천안아산신문', 'www.canews.kr'),
    localRss('홍주일보', 'www.hjn24.com'),
  ],
  광주: [
    localRss('광남신문', 'www.gjdream.com'),
    localRss('광주in', 'www.gwangjuin.com'),
    localRss('광주타임즈', 'www.gjtnews.com'),
    localRss('남도일보', 'www.namdonews.com'),
    localRss('시민의소리', 'www.siminsori.com'),
    localRss('투데이광주전남', 'www.todaygwangju.com'),
  ],
  전북: [
    localRss('부안독립신문', 'www.ibuan.com'),
    localRss('장수신문', 'www.jangsunews.co.kr'),
    localRss('전라일보', 'www.jeollailbo.com'),
    localRss('전민일보', 'www.jeonmin.co.kr'),
    localRss('전북도민일보', 'www.domin.co.kr'),
    rss('전북일보', 'https://www.jjan.kr/news/rssAll'),
    localRss('전북중앙', 'www.jjn.co.kr'),
    localRss('정읍신문', 'www.jnewsk.com'),
    localRss('진안신문', 'www.janews.co.kr'),
  ],
  전남: [
    localRss('강진신문', 'www.gjon.com'),
    localRss('광양뉴스', 'www.gynet.co.kr'),
    localRss('목포타임즈', 'www.mokpotimes.com'),
    localRss('여수넷통뉴스', 'www.netongs.com'),
    localRss('여수신문', 'www.yeosunews.net'),
    localRss('영광신문', 'www.ygnews.co.kr'),
    localRss('장흥신문', 'www.jhnews.co.kr'),
    localRss('전남타임스', 'www.jntimes.kr'),
    localRss('주간장성신문', 'www.jsnews.co.kr'),
    localRss('함평신문', 'www.hpnews.kr'),
  ],
  대구: [
    localRss('강북인터넷뉴스', 'www.kbinews.com'),
    localRss('대구교육신문', 'www.edudaegu.co.kr'),
    localRss('대구뉴스', 'www.dg1news.com'),
    localRss('대구신문', 'www.idaegu.co.kr'),
    localRss('대구일보', 'www.idaegu.com'),
    localRss('대구포커스신문사', 'www.daegufocus.co.kr'),
    localRss('매일신문', 'www.imaeil.com', '/rss'),
    rss('푸른신문와이드인', 'https://www.prsinmun.co.kr/rss_view.php'),
  ],
  경북: [
    localRss('경북 탑 뉴스', 'www.ktn1.net'),
    localRss('경북도민일보', 'www.hidomin.com'),
    localRss('경북브리핑뉴스', 'www.kbbn.co.kr'),
    localRss('경북일보', 'www.kyongbuk.co.kr'),
    localRss('경산일보', 'www.gsilbo.kr'),
    localRss('김천일보', 'www.gcilbo.kr'),
    localRss('영남교육신문', 'www.ynedunews.com'),
  ],
  부산: [
    rss('뉴스부산', 'https://newsbusan.com/rss_view.php'),
    localRss('뉴스앤부산', 'www.newsnbusan.com'),
    localRss('복지TV부울경방송', 'www.wbcb.co.kr'),
    rss('부산경제', 'https://bseconomy.com/rss_view.php'),
    localRss('부산신문', 'www.busanshinmun.co.kr'),
    localRss('부울경뉴스', 'www.bulgungnews.com'),
    localRss('영남신문', 'www.ynamnews.co.kr'),
    localRss('투데이 부산', 'www.todaybusan.net'),
  ],
  울산: [
    localRss('경상일보', 'www.ksilbo.co.kr'),
    rss('뉴스 울산', 'https://www.nunnews.kr/rss/latest-posts'),
    localRss('울산매일', 'www.iusm.co.kr'),
    localRss('울산신문', 'www.ulsanpress.net'),
    localRss('울산제일일보', 'www.ujeil.com'),
  ],
  경남: [
    localRss('거제신문', 'www.geojenews.co.kr'),
    localRss('거제저널', 'www.geojejournal.co.kr'),
    localRss('경남도민일보', 'www.idomin.com'),
    localRss('경남매일', 'www.gnmaeil.com'),
    localRss('경남일보', 'www.gnnews.co.kr'),
    localRss('김해뉴스', 'www.gimhaenews.co.kr'),
    localRss('뉴스경남', 'www.newsgn.com'),
    localRss('양산신문', 'www.yangsanilbo.com'),
    localRss('통영신문', 'www.tynewspaper.co.kr'),
    localRss('한산신문', 'www.hansannews.com'),
  ],
  제주: [
    localRss('뉴스제주', 'www.newsjeju.net'),
    localRss('미디어제주', 'www.mediajeju.com'),
    localRss('서귀포신문', 'www.seogwipo.co.kr'),
    localRss('제주뉴스', 'www.jejunews.biz'),
    localRss('제주도민일보', 'www.jejudomin.co.kr'),
    localRss('제주의소리', 'www.jejusori.net'),
    localRss('제주일보', 'www.jejunews.com'),
    localRss('제주투데이', 'www.ijejutoday.com'),
    localRss('제주환경일보', 'www.newsje.com'),
    localRss('헤드라인제주', 'www.headlinejeju.co.kr'),
  ],
};

export const domesticPublishers:Publisher[] = regions.flatMap(region =>
  catalogue[region].map(feed=>({...feed,region})));
export const regionalCount=domesticPublishers.length-catalogue.전국.length;
export function brandKey(name:string) {
  return name.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
}
const publishers=new Map(domesticPublishers.map(p=>[brandKey(p.source),p]));
export function publisherFor(name:string) {
  return publishers.get(brandKey(name));
}
