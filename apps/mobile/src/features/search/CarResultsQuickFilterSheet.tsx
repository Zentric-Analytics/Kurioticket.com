import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Check } from "lucide-react-native";
import { useMobileLocalization } from "../../localization/MobileLocalizationProvider";
import { useAppTheme } from "../../theme/AppTheme";
import { appFonts } from "../../theme/typography";
import type { CarSort, SelectedCarFilters } from "../../../../../src/lib/cars/carResults";
import { FLIGHT_FILTER_LIGHT_CANVAS, FLIGHT_FILTER_LIGHT_OUTLINE, FlightResultsSheetShell } from "./FlightResultsSheetShell";
import type { CarFilterGroup } from "../../../../../src/lib/cars/carFilterPresentation";
import { carFilterCopy, carFilterGroupLabel, carFilterOptionLabel } from "./carFilterCopy";
import { ui } from "./SearchUi";

type Kind = "sort" | string;
type Props = { kind: Kind; group?: CarFilterGroup; filters: SelectedCarFilters; sort: CarSort; onApplyFilters: (filters: SelectedCarFilters) => void; onApplySort: (sort: CarSort) => void; onClose: () => void };
const sortOptions: Array<{value:CarSort;label:string;description:string}> = [{value:"recommended",label:"Recommended",description:"Best overall value first"},{value:"lowestTotal",label:"Total price",description:"Lowest rental total first"},{value:"topRated",label:"Top rated",description:"Highest supplier rating first"}];

export function CarResultsQuickFilterSheet({kind,group,filters,sort,onApplyFilters,onApplySort,onClose}:Props){
 const {theme}=useAppTheme(); const {locale,direction}=useMobileLocalization(); const copy=useMemo(()=>carFilterCopy(locale),[locale]);
 const [draft, setDraft] = useState({ options: filters[kind] ?? [], sort });
 const latest = useRef(draft);
 const finished = useRef(false);
 const updateDraft = (next: typeof draft) => {
   if (finished.current) return;
   latest.current = next;
   setDraft(next);
 };
 const close = () => {
   if (finished.current) return;
   finished.current = true;
   onClose();
 };
 const apply = () => {
   if (finished.current) return;
   finished.current = true;
   if (kind === "sort") onApplySort(latest.current.sort);
   else onApplyFilters({ ...filters, [kind]: latest.current.options });
   onClose();
 };
 const reset = () => updateDraft(kind === "sort" ? { ...latest.current, sort: "recommended" } : { ...latest.current, options: [] });
 const toggleOption = (id: string) => {
   const options = latest.current.options;
   updateDraft({ ...latest.current, options: options.includes(id) ? options.filter(option => option !== id) : [...options, id] });
 };
 const title=kind==="sort"?"Sort":group?carFilterGroupLabel(copy,group):copy.filters;
 const outline=theme.dark?theme.border:FLIGHT_FILTER_LIGHT_OUTLINE,canvas=theme.dark?theme.background:FLIGHT_FILTER_LIGHT_CANVAS;
 const footer=<View style={styles.footer}><Pressable accessibilityRole="button" onPress={reset} style={({pressed})=>[styles.reset,{borderColor:outline},pressed&&styles.pressed]}><Text style={[styles.buttonText,{color:theme.textPrimary}]}>Reset</Text></Pressable><Pressable accessibilityRole="button" onPress={apply} style={({pressed})=>[styles.apply,pressed&&styles.pressed]}><Text style={[styles.buttonText,{color:"white"}]}>Apply</Text></Pressable></View>;
 return <FlightResultsSheetShell visible title={title} closeLabel={copy.close} onClose={close} insetFlightQuickSheet flightFilterAppearance quickBackdropVariant="flight" footer={footer}><ScrollView style={[styles.body,{backgroundColor:canvas}]} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>{kind==="sort"?<View accessibilityRole="radiogroup">{sortOptions.map(option=>{const selected=draft.sort===option.value;return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{selected}} onPress={()=>updateDraft({...latest.current,sort:option.value})} style={({pressed})=>[styles.sortRow,pressed&&styles.pressed]}><View style={styles.copy}><Text style={[styles.label,{color:theme.textPrimary}]}>{option.label}</Text><Text style={[styles.description,{color:theme.textSecondary}]}>{option.description}</Text></View>{selected?<Check size={17} color={ui.blue}/>:null}</Pressable>})}</View>:group?.options.map(option=>{const selected=draft.options.includes(option.id);return <Pressable key={option.id} accessibilityRole="checkbox" accessibilityState={{checked:selected}} accessibilityLabel={`${carFilterOptionLabel(copy,option)}, ${option.count}`} onPress={()=>toggleOption(option.id)} style={({pressed})=>[styles.row,direction==="rtl"&&styles.rtl,pressed&&styles.pressed]}><View style={[styles.box,{borderColor:selected?ui.blue:outline,backgroundColor:selected?ui.blue:"transparent"}]}>{selected?<Check size={14} strokeWidth={3} color="white"/>:null}</View><Text style={[styles.label,{color:theme.textPrimary,textAlign:direction==="rtl"?"right":"left",writingDirection:direction}]}>{carFilterOptionLabel(copy,option)}</Text><Text style={[styles.count,{color:theme.textSecondary}]}>{option.count}</Text></Pressable>} )}</ScrollView></FlightResultsSheetShell>;
}
const styles=StyleSheet.create({body:{flexShrink:1},content:{padding:16},footer:{flexDirection:"row",gap:10},reset:{minWidth:116,height:49,borderWidth:1,borderRadius:12,alignItems:"center",justifyContent:"center"},apply:{flex:1,height:49,borderRadius:12,backgroundColor:ui.blue,alignItems:"center",justifyContent:"center"},buttonText:{fontSize:15,fontWeight:"700",fontFamily:appFonts.bold},pressed:{opacity:0.65},row:{minHeight:52,paddingHorizontal:10,flexDirection:"row",alignItems:"center",gap:10},rtl:{flexDirection:"row-reverse"},box:{width:20,height:20,borderRadius:4,borderWidth:1.5,alignItems:"center",justifyContent:"center"},label:{flex:1,fontSize:14,lineHeight:20,fontWeight:"600",fontFamily:appFonts.semibold},count:{fontSize:13,fontFamily:appFonts.medium},sortRow:{minHeight:52,flexDirection:"row",alignItems:"center",paddingHorizontal:10,paddingVertical:7},copy:{flex:1,minWidth:0},description:{fontSize:10.5,lineHeight:14,fontFamily:appFonts.medium}});
