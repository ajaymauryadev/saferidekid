import BookingPinMap,{type DevicePoint,type MapPoint} from './booking-pin-map';
import {usePublicLocale} from './public-locale';

export function UrgentPickupMap({device,selected,onSelect,label='pickup'}:{device:DevicePoint;selected:MapPoint|null;onSelect:(point:MapPoint)=>void;label?:string}){
  const hi=usePublicLocale().language==='hi';
  return <div className="urgent-pin-picker">
    <strong>{hi?(label==='pickup'?'पिकअप पिन चुनें':'गंतव्य पिन चुनें'):`Choose the ${label} pin`}</strong>
    <p>{hi?'नीला बिंदु GPS है; गुलाबी पिन चुनी हुई जगह है। पिन बदलने के लिए नक्शे पर टैप करें।':'Blue dot is device GPS; pink pin is the selected pickup. Tap the map to change the pin.'}</p>
    <BookingPinMap device={device} point={selected} select={onSelect}/>
    <p role="status">{selected?`${hi?'चुनी हुई जगह':'Selected point'} · ${selected.latitude.toFixed(5)}, ${selected.longitude.toFixed(5)}. `:hi?'अभी पिकअप पिन नहीं चुना गया। ':'No pickup pin selected yet. '}{hi?'GPS सटीकता':'GPS accuracy'} ±{Math.round(device.accuracy)} m.</p>
  </div>;
}
