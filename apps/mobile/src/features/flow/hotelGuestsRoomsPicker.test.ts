import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { hotelSearchParams, updateHotelFormOccupancy } from "./hotelSearchModel";

const source = readFileSync(fileURLToPath(new URL("./HotelSearchPanel.tsx", import.meta.url)), "utf8");
const sheet = source.slice(source.indexOf("function HotelGuestsRoomsSheet"));
const guestContent = sheet.slice(sheet.indexOf("const guestContent"), sheet.indexOf("if (presentation ==="));
const counterButton = source.slice(source.indexOf("function CounterButton"), source.indexOf("const styles = StyleSheet.create"));
const stay = { destination: "Paris", checkIn: "2030-04-01", checkOut: "2030-04-03", guests: 2, rooms: 1 };

test("hotel picker exposes the complete website content in native order", () => {
  const concepts = [">GUESTS<", 'label="Adults"', "Ages 18+", 'label="Children"', "Ages 0–17", ">ROOMS<", 'label="Rooms"', "Separate rooms", "Pet-friendly", "Only show stays that allow pets"];
  let previous = -1;
  for (const concept of concepts) {
    const index = guestContent.indexOf(concept);
    assert.ok(index > previous, `${concept} should be present in order`);
    previous = index;
  }
  assert.doesNotMatch(source, /Guests and rooms/);
  assert.doesNotMatch(source, /function CountModal/);
});

test("hotel picker uses bounded separate drafts and commits their total only on Done", () => {
  assert.match(source, /const \[draft, setDraft\] = useState<GuestsRoomsDraft>/);
  assert.match(source, /if \(visible\) setDraft\(\{ adults, children, rooms, petFriendly \}\)/);
  assert.match(source, /maximum=\{HOTEL_LIMITS\.guests\.max - draft\.children\}/);
  assert.match(source, /maximum=\{HOTEL_LIMITS\.guests\.max - draft\.adults\}/);
  assert.match(source, /minimum=\{HOTEL_LIMITS\.rooms\.min\} maximum=\{HOTEL_LIMITS\.rooms\.max\}/);
  assert.match(source, /onDone=\{\(draft\) => \{ update\(updateHotelFormOccupancy\(form, draft\)\)/);
  const committed = updateHotelFormOccupancy(stay, { adults: 2, children: 1, rooms: 2, petFriendly: false });
  assert.equal(committed.guests, 3);
  assert.equal(committed.rooms, 2);
  assert.match(source, /onRequestClose=\{onCancel\}/);
  assert.match(source, /onPress=\{onCancel\}/);
  assert.match(source, /onPress=\{\(\) => onDone\(draft\)\}/);
});

test("pet-friendly is an accessible committed intent for server capability validation", () => {
  assert.match(source, /accessibilityRole="switch" accessibilityState=\{\{ checked: draft\.petFriendly \}\}/);
  assert.match(source, /<HotelGuestsRoomsSheet[^>]+petFriendly=\{form\.petFriendly \?\? false\}/);
  const committed = updateHotelFormOccupancy(stay, { adults: 2, children: 0, rooms: 1, petFriendly: true });
  assert.equal(hotelSearchParams(committed).petFriendly, "true");
});

test("picker uses the web icon family with decorative native icons", () => {
  assert.match(source, /import \{ Baby, BedDouble, Minus, PawPrint, Plus, UserRound, type LucideIcon \} from "lucide-react-native"/);
  assert.match(sheet, /<PickerRow icon=\{UserRound\} label="Adults"/);
  assert.match(sheet, /<PickerRow icon=\{Baby\} label="Children"/);
  assert.match(sheet, /<PickerRow icon=\{BedDouble\} label="Rooms"/);
  assert.match(sheet, /<PickerIcon icon=\{PawPrint\}\/\>/);
  assert.match(sheet, /accessible=\{false\} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"/);
});

test("guests share one card while rooms and pet-friendly use separate cards", () => {
  assert.match(guestContent, /<View style=\{styles\.pickerSection\}>\s*<Text[^>]+>GUESTS<\/Text>\s*<View style=\{\[styles\.pickerCard[^>]+>\s*<PickerRow icon=\{UserRound\}[\s\S]*?<View style=\{\[styles\.pickerDivider[^>]+\/>\s*<PickerRow icon=\{Baby\}[\s\S]*?<\/View>\s*<\/View>/);
  assert.match(guestContent, /<Text[^>]+>ROOMS<\/Text>\s*<View style=\{\[styles\.pickerCard[^>]+>\s*<PickerRow icon=\{BedDouble\}[\s\S]*?<\/View>\s*<\/View>\s*<View style=\{\[styles\.pickerCard/);
  assert.equal((guestContent.match(/styles\.pickerDivider/g) ?? []).length, 1, "exactly one divider should render between the guest rows");
});

test("pet switch has a flexible copy area and fixed trailing slot", () => {
  assert.match(sheet, /<View style=\{styles\.petRow\}>\s*<PickerIcon icon=\{PawPrint\}\/\>\s*<View style=\{styles\.petCopy\}>[\s\S]*?<\/View>\s*<View style=\{styles\.petSwitchSlot\}><Switch/);
  assert.match(sheet, /petCopy:\{flex:1,minWidth:0/);
  assert.match(sheet, /petSwitchSlot:\{width:52,flexShrink:0,alignItems:"flex-end",justifyContent:"center"\}/);
  assert.doesNotMatch(sheet, /petSwitchSlot:\{[^}]*position:"absolute"/);
});

test("counter controls remain accessible, bounded, and non-shrinking", () => {
  assert.match(sheet, /counterActions:\{flexShrink:0/);
  assert.match(sheet, /accessibilityRole="button" accessibilityLabel=\{label\} accessibilityState=\{\{ disabled \}\} disabled=\{disabled\}/);
  assert.match(sheet, /icon=\{Minus\}/);
  assert.match(sheet, /icon=\{Plus\}/);
});

test("counter buttons keep compact visuals with an expanded touch target", () => {
  assert.match(counterButton, /<Pressable[^>]*style=\{styles\.controlTarget\}/);
  assert.match(sheet, /controlTarget:\{width:44,height:44/);
});

test("sheet uses theme surface, safe area, and separate backdrop layers", () => {
  assert.match(source, /backgroundColor: ft\.colors\.surface/);
  assert.match(source, /<View style=\{styles\.sheetPosition\} pointerEvents="box-none">/);
  assert.match(source, /StyleSheet\.absoluteFill/);
  assert.doesNotMatch(source, /backgroundColor:\s*["']white["']/);
});


test("Guests and Rooms Done is explicitly iconless", () => {
  assert.match(sheet, /<PrimaryButton label="Done" icon=\{null\} size="compact" onPress=\{\(\) => onDone\(draft\)\}\/>/);
});
