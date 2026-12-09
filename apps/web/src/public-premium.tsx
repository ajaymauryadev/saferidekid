import { Link } from 'react-router-dom';
import { ArrowRight, BusFront, CalendarDays, MapPin, Phone, ShieldCheck } from 'lucide-react';
import { PublicLayout } from './public-layout';
import { usePublicLocale } from './public-locale';
import { publicApi } from './store';
import { callLink } from './contact-links';
import './public-premium.css';

function OwnerContact({ phone }: { phone?: string | null }) {
  const { language } = usePublicLocale();
  const href = callLink(phone ?? null);
  return href ? <a className="button white" href={href}><Phone size={18}/>{language === 'hi' ? 'मालिक को कॉल करें' : 'Call operator'}</a>
    : <Link className="button white" to="/contact">{language === 'hi' ? 'संपर्क करें' : 'Contact operator'}</Link>;
}

export function PremiumHome() {
  const { language } = usePublicLocale();
  const hi = language === 'hi';
  const { data: business } = publicApi.useBusinessQuery();
  const { data: vehicles = [] } = publicApi.useVehiclesQuery();
  const photo = vehicles.find(vehicle => vehicle.services.includes('school') && vehicle.imageUrl && vehicle.imageUrl !== '/assets/saferide-van.webp')?.imageUrl;
  return <PublicLayout><div className="container premium-home">
    <section className="premium-hero"><div className="premium-hero-copy">
      <span className="eyebrow"><ShieldCheck size={17}/>{hi ? 'स्कूल के बच्चों की यात्रा' : 'School child tracking'}</span>
      <h1>{hi ? 'बच्चे की स्कूल यात्रा की जानकारी, एक जगह।' : 'Follow your child’s school journey.'}</h1>
      <p>{hi ? 'अधिकृत अभिभावक ड्राइवर द्वारा दर्ज पिकअप और ड्रॉप अपडेट देख सकते हैं। चालू स्कूल यात्रा में अनुमति से साझा वाहन की लोकेशन और उसका समय भी दिखता है।' : 'Authorized parents can see driver-confirmed pickup and drop updates. During an active school run, consented vehicle location appears with its update time.'}</p>
      <div className="premium-hero-actions"><Link className="button primary" to="/app/school/track"><MapPin size={18}/>{hi ? 'बच्चे की यात्रा देखें' : 'Track school ride'}<ArrowRight size={17}/></Link><Link className="button secondary" to="/app/school/apply"><BusFront size={18}/>{hi ? 'स्कूल सेवा का अनुरोध' : 'Request school service'}</Link><OwnerContact phone={business?.phone}/></div>
      <div className="premium-hero-proof"><span><ShieldCheck size={15}/>{hi ? 'ड्राइवर की पुष्टि वाले अपडेट' : 'Driver-confirmed events'}</span><span><ShieldCheck size={15}/>{hi ? 'पुरानी लोकेशन स्पष्ट दिखाई जाती है' : 'Stale location clearly marked'}</span></div>
    </div><div className="premium-hero-media"><img src={photo ?? '/assets/saferide-van.webp'} alt={photo ? (hi ? 'मालिक द्वारा प्रकाशित स्कूल वाहन' : 'Operator-published school vehicle') : (hi ? 'स्कूल वाहन का चित्र' : 'Illustration of a school vehicle')} width="680" height="440" fetchPriority="high"/><span className="media-caption">{photo ? (hi ? 'मालिक द्वारा प्रकाशित वाहन' : 'Operator-published vehicle') : (hi ? 'चित्र · वास्तविक वाहन की तस्वीर नहीं' : 'Illustration · not a photo of the actual vehicle')}</span></div></section>
    <section className="premium-section"><div className="premium-heading"><span className="eyebrow">{hi ? 'स्कूल यात्रा' : 'School journey'}</span><h2>{hi ? 'हर पड़ाव की साफ़ स्थिति।' : 'Clear updates at each stop.'}</h2></div><div className="school-showcase"><div className="school-story"><ol className="journey-steps">{(hi ? ['स्कूल के लिए चढ़े', 'स्कूल पहुँचे', 'वापसी के लिए चढ़े', 'घर उतरे'] : ['Boarded for school', 'Reached school', 'Boarded for return', 'Dropped at home']).map((step, index) => <li key={step}><span>{String(index + 1).padStart(2, '0')}</span><strong>{step}</strong><small>{hi ? 'ड्राइवर की पुष्टि के बाद' : 'After driver confirmation'}</small></li>)}</ol></div><div className="school-preview card"><span className="eyebrow">{hi ? 'नमूना स्क्रीन · वास्तविक बच्चे का डेटा नहीं' : 'Sample interface · no live child data'}</span><h3>{hi ? 'आज की स्कूल यात्रा' : 'Today’s school ride'}</h3><p>{hi ? 'तय स्कूल सेवा शुरू होने पर अधिकृत परिवार को अपडेट दिखते हैं। GPS पुराना या अनुपलब्ध हो सकता है।' : 'Authorized families see updates once an assigned school run starts. GPS can become stale or unavailable.'}</p><Link className="button primary" to="/app/school/track">{hi ? 'लॉग इन करके देखें' : 'Sign in to track'} <ArrowRight size={17}/></Link></div></div></section>
    <section className="premium-section"><div className="premium-heading"><span className="eyebrow">{hi ? 'स्कूल सेवा' : 'School service'}</span><h2>{hi ? 'बच्चे की यात्रा से जुड़ी ज़रूरी चीज़ें।' : 'Everything needed for a school ride.'}</h2></div><div className="premium-services"><Link className="premium-service card" to="/app/school/apply"><BusFront/><h3>{hi ? 'स्कूल सेवा का अनुरोध' : 'School enrollment'}</h3><p>{hi ? 'रास्ता और मासिक शुल्क प्रस्ताव भेजें।' : 'Request a route and propose the monthly fee.'}</p></Link><Link className="premium-service card" to="/app/school/track"><MapPin/><h3>{hi ? 'बच्चे की स्थिति' : 'Child tracking'}</h3><p>{hi ? 'पुष्ट यात्रा अपडेट और अधिकृत लाइव लोकेशन देखें।' : 'See confirmed ride events and authorized vehicle location.'}</p></Link><Link className="premium-service card" to="/app/school/leave"><CalendarDays/><h3>{hi ? 'छुट्टी दर्ज करें' : 'Mark leave'}</h3><p>{hi ? 'स्कूल यात्रा के लिए बच्चे की अनुपस्थिति बताएं।' : 'Report a child’s absence from a school ride.'}</p></Link></div></section>
    <section className="premium-contact"><div><span className="eyebrow">{hi ? 'संपर्क' : 'Contact'}</span><h2>{hi ? 'स्कूल के रास्ते या बच्चे की यात्रा के बारे में पूछें।' : 'Ask about school routes and your child’s ride.'}</h2><p>{business?.serviceArea ?? (hi ? 'सेवा क्षेत्र की पुष्टि मालिक करेंगे।' : 'The operator confirms the service area.')}</p></div><div><OwnerContact phone={business?.phone}/><Link className="button primary" to="/contact">{hi ? 'संदेश भेजें' : 'Send an enquiry'} <ArrowRight size={17}/></Link></div></section>
  </div></PublicLayout>;
}

export function PremiumServices() {
  const { language } = usePublicLocale();
  const hi = language === 'hi';
  return <PublicLayout><div className="container premium-inner"><span className="eyebrow">{hi ? 'स्कूल परिवहन' : 'School transport'}</span><h1>{hi ? 'बच्चों की स्कूल यात्रा और ट्रैकिंग।' : 'School rides and child tracking.'}</h1><p className="lead">{hi ? 'स्कूल सेवा के लिए आवेदन करें। मंज़ूरी और ड्यूटी तय होने के बाद बच्चे की यात्रा के अपडेट देखें।' : 'Apply for school transport. After approval and assignment, follow your child’s ride updates.'}</p><div className="premium-services"><Link className="premium-service card" to="/app/school/apply"><BusFront/><h2>{hi ? 'स्कूल सेवा' : 'School service'}</h2><p>{hi ? 'रास्ता, सीट और मासिक शुल्क की पुष्टि के बाद सेवा शुरू होती है।' : 'Service begins after route, seat and monthly fee confirmation.'}</p><span>{hi ? 'अनुरोध करें' : 'Request service'} <ArrowRight size={17}/></span></Link><Link className="premium-service card" to="/app/school/track"><MapPin/><h2>{hi ? 'बच्चे की यात्रा देखें' : 'Track a child’s ride'}</h2><p>{hi ? 'केवल अधिकृत परिवार को चालू स्कूल यात्रा की स्थिति दिखती है।' : 'Only authorized family can see the active school ride status.'}</p><span>{hi ? 'देखें' : 'Open tracking'} <ArrowRight size={17}/></span></Link></div></div></PublicLayout>;
}
