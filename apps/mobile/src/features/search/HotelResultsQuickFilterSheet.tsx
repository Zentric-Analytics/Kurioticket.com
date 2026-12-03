import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Check } from "lucide-react-native";
import { useAppTheme } from "../../theme/AppTheme";
import { appFonts } from "../../theme/typography";
import { convertAmount, formatMarketCurrency, type ExchangeRates } from "../currency/displayCurrency";
import { FlightRangeSlider } from "./FlightRangeSlider";
import { FLIGHT_FILTER_LIGHT_CANVAS, FLIGHT_FILTER_LIGHT_OUTLINE, FlightResultsSheetShell } from "./FlightResultsSheetShell";
import { ui } from "./SearchUi";
import { HotelFilterOptionsStatus } from "./HotelFilterOptionsStatus";
import type { HotelFilterOptions, HotelFilters, HotelStarRating } from "./hotelFilters";
import { defaultHotelSort, hotelSortOptions, type HotelSortMode } from "./hotelSort";

export type HotelResultsQuickFilterKind = "sort" | "price" | "stars" | "facilities" | "roomTypes";
type Props={generation?:object;onResetPending?:()=>void;kind:HotelResultsQuickFilterKind;sort:HotelSortMode;filters:HotelFilters;options:HotelFilterOptions|null;optionsError?:boolean;optionsUpdating?:boolean;preserveFacetDraft?:boolean;onRetryOptions?:()=>void;displayCurrency:string;rates:ExchangeRates;stayNights:number;onSortChange:(next:HotelSortMode)=>void;onChange:Dispatch<SetStateAction<HotelFilters>>;onClose:()=>void};

const quickFilterTitle=(kind:HotelResultsQuickFilterKind)=>kind==="sort"?"Sort":kind==="price"?"Total price":kind==="stars"?"Hotel class":kind==="facilities"?"Facilities":"Room & bed";

export function HotelResultsQuickFilterSheet(props:Props){
 const {theme}=useAppTheme();
 // Sort choices are independent of facets/FX. Preserve that draft and avoid
 // retaining an obsolete inventory generation just to identify the sort sheet.
 const inputs=props.kind==="sort"
  ?{options:null,rates:null,filters:null,kind:props.kind,currency:null,generation:null}
  :{options:props.preserveFacetDraft&&props.kind!=="price"?null:props.options,rates:props.rates,filters:props.filters,kind:props.kind,currency:props.displayCurrency,generation:props.generation};
 const [owner,setOwner]=useState({...inputs,revision:0});
 if(owner.options!==inputs.options||owner.rates!==inputs.rates||owner.filters!==inputs.filters||owner.kind!==inputs.kind||owner.currency!==inputs.currency||owner.generation!==inputs.generation)
  setOwner({...inputs,revision:owner.revision+1});
 if(!props.options&&props.kind!=="sort"){
  const clear=()=>{if(props.onResetPending){props.onResetPending();return;}props.onChange(current=>{
   switch(props.kind){case "price":return {...current,minimumPrice:null,maximumPrice:null};case "stars":return {...current,starRatings:[]};case "facilities":return {...current,facilities:[]};case "roomTypes":return {...current,roomTypes:[]};default:return current;}
  });};
  const footer=<View style={styles.footerActions}><Pressable accessibilityRole="button" accessibilityLabel="Reset hotel filter" onPress={clear} style={[styles.reset,{borderColor:theme.border}]}><Text style={[styles.buttonText,{color:theme.textPrimary}]}>Reset</Text></Pressable><Pressable accessibilityRole="button" accessibilityState={{disabled:true}} disabled style={[styles.apply,{opacity:.45}]}><Text style={[styles.buttonText,{color:"white"}]}>Apply</Text></Pressable></View>;
  return <FlightResultsSheetShell visible title={quickFilterTitle(props.kind)} closeLabel="Close filters" onClose={props.onClose} insetFlightQuickSheet flightFilterAppearance quickBackdropVariant="flight" footer={footer}>
   <HotelFilterOptionsStatus error={props.optionsError??false} onRetry={props.onRetryOptions}/>
  </FlightResultsSheetShell>;
 }
 return <ReadyHotelQuickFilter key={owner.revision} {...props}/>;
}

function ReadyHotelQuickFilter({kind,sort,filters,options,optionsUpdating=false,optionsError=false,onRetryOptions,displayCurrency,rates,onSortChange,onChange,onClose}:Props){
 const {theme}=useAppTheme(),price=options?.price;
 const filterCanvas=theme.dark?theme.background:FLIGHT_FILTER_LIGHT_CANVAS;
 const filterOutline=theme.dark?theme.border:FLIGHT_FILTER_LIGHT_OUTLINE;
 const visibleCurrency=displayCurrency==="USD"||convertAmount(1,"USD",displayCurrency,rates)!==null?displayCurrency:"USD";
 const toDisplay=(usd:number)=>convertAmount(usd,"USD",visibleCurrency,rates)??usd;
 const fromDisplay=(value:number)=>convertAmount(value,visibleCurrency,"USD",rates);
 const initialMin=filters.minimumPrice??price?.minimum??0,initialMax=filters.maximumPrice??price?.maximum??0;
 const [range,setRange]=useState({min:initialMin,max:initialMax});
 const [minimumText,setMinimumText]=useState(String(Math.round(toDisplay(initialMin))));
 const [maximumText,setMaximumText]=useState(String(Math.round(toDisplay(initialMax))));
 const [stars,setStars]=useState<HotelStarRating[]>([...filters.starRatings]);
 const [facilities,setFacilities]=useState<string[]>([...filters.facilities]);
 const [roomTypes,setRoomTypes]=useState<string[]>([...filters.roomTypes]);
 const [sortMode,setSortMode]=useState<HotelSortMode>(sort);
 const title=kind==="sort"?"Sort":kind==="price"?"Total price":kind==="stars"?"Hotel class":kind==="facilities"?"Facilities":"Room & bed";
 const live=useRef(true);
 useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const selectSortMode=(next:HotelSortMode)=>{if(next!==sortMode)setSortMode(next);};
 const syncText=(next:{min:number;max:number})=>{setRange(next);setMinimumText(String(Math.round(toDisplay(next.min))));setMaximumText(String(Math.round(toDisplay(next.max))));};
 const commitText=(edge:"min"|"max",text:string)=>{if(!price||!text.trim())return syncText(range);const parsed=Number(text);if(!Number.isFinite(parsed))return syncText(range);const usd=fromDisplay(parsed);if(usd===null||!Number.isFinite(usd))return syncText(range);syncText(edge==="min"?{min:Math.min(Math.max(price.minimum,usd),range.max),max:range.max}:{min:range.min,max:Math.max(Math.min(price.maximum,usd),range.min)});};
 const reset=()=>{switch(kind){case "sort":setSortMode(defaultHotelSort);break;case "price":if(price)syncText({min:price.minimum,max:price.maximum});break;case "stars":setStars([]);break;case "facilities":setFacilities([]);break;case "roomTypes":setRoomTypes([]);break;}};
 const apply=()=>{if(!live.current)return;if(kind==="sort"){onSortChange(sortMode);onClose();return;}onChange(current=>{switch(kind){case "price":return price?{...current,minimumPrice:range.min<=price.minimum?null:range.min,maximumPrice:range.max>=price.maximum?null:range.max}:current;case "stars":return {...current,starRatings:stars};case "facilities":return {...current,facilities};case "roomTypes":return {...current,roomTypes};}});onClose();};
 const toggleStar=(star:HotelStarRating)=>setStars(current=>(current.includes(star)?current.filter(value=>value!==star):[...current,star]).sort((a,b)=>b-a) as HotelStarRating[]);
 const toggleFacility=(value:string)=>setFacilities(current=>current.includes(value)?current.filter(item=>item!==value):[...current,value]);
 const toggleRoomType=(value:string)=>setRoomTypes(current=>current.includes(value)?current.filter(item=>item!==value):[...current,value]);
 const footer=<View style={styles.footerActions}><Pressable accessibilityRole="button" onPress={reset} style={[styles.reset,{borderColor:filterOutline}]}><Text style={[styles.buttonText,{color:theme.textPrimary}]}>Reset</Text></Pressable><Pressable accessibilityRole="button" onPress={apply} style={styles.apply}><Text style={[styles.buttonText,{color:"white"}]}>Apply</Text></Pressable></View>;
 return <FlightResultsSheetShell visible title={title} closeLabel="Close filters" onClose={onClose} insetFlightQuickSheet flightFilterAppearance quickBackdropVariant="flight" footer={footer}>
     <ScrollView style={[styles.body,{backgroundColor:filterCanvas}]} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={kind==="facilities"||kind==="roomTypes"}>
       {optionsError?<View><Text style={{color:theme.textSecondary}}>Filter counts could not be refreshed.</Text>{onRetryOptions?<Pressable accessibilityRole="button" onPress={onRetryOptions}><Text style={{color:ui.blue}}>Retry filters</Text></Pressable>:null}</View>:null}
       {optionsUpdating?<Text accessibilityLiveRegion="polite" style={{color:theme.textSecondary}}>Updating filter counts…</Text>:null}
      {kind==="sort"?<View accessibilityRole="radiogroup" style={styles.sortOptions}>{hotelSortOptions.map(option=>{const selected=sortMode===option.value;return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{selected}} onPress={()=>selectSortMode(option.value)} style={styles.sortOption}><View style={styles.sortCopy}><Text style={[styles.sortLabel,{color:theme.textPrimary}]}>{option.label}</Text><Text style={[styles.sortDescription,{color:theme.textSecondary}]}>{option.description}</Text></View>{selected?<Check size={17} strokeWidth={1.3} color={theme.dark?"#8FB5FF":ui.blue}/>:null}</Pressable>})}</View>:null}
      {kind==="price"&&price?<View style={styles.priceCard}><View style={styles.inputs}><PriceInput label="Minimum" value={minimumText} filterOutline={filterOutline} onChange={setMinimumText} onEnd={()=>commitText("min",minimumText)}/><PriceInput label="Maximum" value={maximumText} filterOutline={filterOutline} onChange={setMaximumText} onEnd={()=>commitText("max",maximumText)}/></View><FlightRangeSlider available={{min:price.minimum,max:price.maximum}} selected={range} step={25} accessibilityLabel="Estimated stay total range" formatValue={value=>formatMarketCurrency(toDisplay(value),visibleCurrency)} onChange={syncText}/><View style={styles.endpoints}><Text style={[styles.endpoint,{color:theme.textSecondary}]}>{formatMarketCurrency(toDisplay(range.min),visibleCurrency)}</Text><Text style={[styles.endpoint,{color:theme.textSecondary}]}>{formatMarketCurrency(toDisplay(range.max),visibleCurrency)}</Text></View></View>:null}
      {kind==="stars"&&options?([5,4,3,2,1] as HotelStarRating[]).filter(star=>options.starCounts[star]>0).map(star=><Choice key={star} label={`${star}-star hotel`} count={options.starCounts[star]} selected={stars.includes(star)} onPress={()=>toggleStar(star)}/>):null}
      {kind==="facilities"&&options?(options.facilities.length?options.facilities.map(option=><Choice key={option.value} label={option.label} count={option.count} selected={facilities.includes(option.value)} onPress={()=>toggleFacility(option.value)}/>):<Text style={[styles.empty,{color:theme.textSecondary}]}>No facilities available for this search.</Text>):null}
      {kind==="roomTypes"&&options?(options.roomTypes.length?options.roomTypes.map(option=><Choice key={option.value} label={option.label} count={option.count} selected={roomTypes.includes(option.value)} onPress={()=>toggleRoomType(option.value)}/>):<Text style={[styles.empty,{color:theme.textSecondary}]}>No room types available for this search.</Text>):null}
     </ScrollView>
 </FlightResultsSheetShell>;
}
function PriceInput({label,value,filterOutline,onChange,onEnd}:{label:string;value:string;filterOutline:string;onChange:(v:string)=>void;onEnd:()=>void}){const {theme}=useAppTheme();return <View style={styles.inputColumn}><Text style={[styles.inputLabel,{color:theme.textSecondary}]}>{label}</Text><TextInput accessibilityLabel={`${label} estimated stay total`} keyboardType="decimal-pad" value={value} onChangeText={onChange} onBlur={onEnd} onSubmitEditing={onEnd} style={[styles.input,{color:theme.textPrimary,borderColor:filterOutline,backgroundColor:theme.surface}]}/></View>}
function Choice({label,count,selected,onPress}:{label:string;count?:number;selected:boolean;onPress:()=>void}){const {theme}=useAppTheme();const filterOutline=theme.dark?theme.border:FLIGHT_FILTER_LIGHT_OUTLINE;return <Pressable accessibilityRole="checkbox" accessibilityState={{checked:selected}} onPress={onPress} style={styles.choice}><View style={[styles.choiceBox,{borderColor:selected?ui.blue:filterOutline,backgroundColor:selected?ui.blue:"transparent"}]}>{selected?<Check size={14} strokeWidth={1.3} color="white"/>:null}</View><Text style={[styles.choiceLabel,{color:theme.textPrimary}]}>{label}</Text>{count!==undefined?<Text style={[styles.count,{color:theme.textSecondary}]}>{count}</Text>:null}</Pressable>}
const styles=StyleSheet.create({footerActions:{flexDirection:"row",gap:10},body:{flexShrink:1},content:{padding:16,gap:6},sortOptions:{paddingHorizontal:16},sortOption:{minHeight:52,flexDirection:"row",alignItems:"center",gap:8,paddingHorizontal:10,paddingVertical:7},sortCopy:{flex:1,minWidth:0},sortLabel:{fontSize:14,lineHeight:20,fontWeight:"600",fontFamily:appFonts.semibold},sortDescription:{marginTop:2,fontSize:13,lineHeight:18,fontWeight:"400",fontFamily:appFonts.regular},priceCard:{paddingVertical:4},inputs:{flexDirection:"row",gap:10,marginBottom:12},inputColumn:{flex:1},inputLabel:{fontSize:13,lineHeight:18,fontWeight:"500",fontFamily:appFonts.medium,marginBottom:6},input:{height:44,borderWidth:1,borderRadius:10,paddingHorizontal:12,fontSize:14,lineHeight:20,fontWeight:"400",fontFamily:appFonts.regular},endpoints:{flexDirection:"row",justifyContent:"space-between"},endpoint:{fontSize:12,lineHeight:16,fontWeight:"400",fontFamily:appFonts.regular},choice:{minHeight:52,paddingHorizontal:10,paddingVertical:6,flexDirection:"row",alignItems:"center",gap:10},choiceBox:{width:20,height:20,borderRadius:4,borderWidth:1.5,alignItems:"center",justifyContent:"center",flexShrink:0},choiceLabel:{flex:1,fontSize:14,lineHeight:20,fontWeight:"400",fontFamily:appFonts.regular},count:{fontSize:12,lineHeight:16,fontWeight:"400",fontFamily:appFonts.regular},empty:{paddingVertical:20,textAlign:"center",fontSize:14,lineHeight:20,fontWeight:"400",fontFamily:appFonts.regular},reset:{minWidth:116,height:49,borderWidth:1,borderRadius:12,alignItems:"center",justifyContent:"center"},apply:{flex:1,height:49,borderRadius:12,backgroundColor:ui.blue,alignItems:"center",justifyContent:"center"},buttonText:{fontSize:14,lineHeight:20,fontFamily:appFonts.semibold,fontWeight:"600"}});
