import {BookingPointSchema, BookingServiceSchema} from '@saferide/shared';
import {z} from 'zod';

export const bookingDraftKey = 'saferide-public-booking-draft';
const text = z.string().max(250).catch('');
const draftPoint = BookingPointSchema.nullable().catch(null);
const draftSchema = z.object({
  pickup:text, destination:text, service:BookingServiceSchema.catch('local'),
  pickupPoint:draftPoint, destinationPoint:draftPoint,
  savedPickupPoint:draftPoint.optional(),savedDestinationPoint:draftPoint.optional(),
  startAt:text, endAt:text, passengers:z.number().catch(1), cargoKg:z.number().catch(0),
  roundTrip:z.boolean().catch(false), plannedWaitingMinutes:z.number().catch(0),
  stops:z.string().catch(''), notes:z.string().catch(''), requestKey:z.uuid().optional().catch(undefined)
});
export function readBookingDraft(){
  let parsed:z.infer<typeof draftSchema>;
  try{parsed=draftSchema.parse(JSON.parse(sessionStorage.getItem(bookingDraftKey) || '{}'));}
  catch{parsed=draftSchema.parse({});}
  const asSaved=(point:typeof parsed.pickupPoint)=>point?{latitude:point.latitude,longitude:point.longitude,source:'SAVED' as const}:null;
  return {...parsed,pickupPoint:null,destinationPoint:null,savedPickupPoint:asSaved(parsed.savedPickupPoint??parsed.pickupPoint),savedDestinationPoint:asSaved(parsed.savedDestinationPoint??parsed.destinationPoint)};
}
