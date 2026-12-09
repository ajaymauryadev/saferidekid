import SharedMap from './shared-map';
import {usePublicLocale} from './public-locale';
import type {MapPoint,DevicePoint} from './map-provider';
import './shared-map.css';
export type {MapPoint,DevicePoint} from './map-provider';
export default function BookingPinMap({point,device,searchCenter,label,select,onCenter}:{point:MapPoint|null;device?:DevicePoint|null;searchCenter?:MapPoint|null;label?:string;select:(point:MapPoint)=>void;onCenter?:(point:MapPoint)=>void}){
  const hi=usePublicLocale().language==='hi';
  return <SharedMap point={point} device={device} searchCenter={searchCenter} label={label} select={select} onCenter={onCenter} hi={hi}/>;
}
