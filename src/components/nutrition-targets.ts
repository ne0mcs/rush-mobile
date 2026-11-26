const activityMultipliers = { sedentary: 1.2, light: 1.375, moderate: 1.55, very_active: 1.725, athlete: 1.9 };
const calorieAdjustments = { lose: -300, maintain: 0, gain: 250 };

export type NutritionProfile = {
  calculation_sex: "male" | "female";
  birth_date: string;
  height_cm: number;
  starting_weight_kg: number;
  current_weight_kg: number;
  activity_level: keyof typeof activityMultipliers;
  nutrition_goal: keyof typeof calorieAdjustments;
  protein_per_kg: number | null;
  calorie_target_override: number | null;
  protein_target_override: number | null;
  carbohydrate_target_override: number | null;
  fat_target_override: number | null;
  water_tracking_enabled: boolean;
  water_target_override_ml: number | null;
  caffeine_limit_override_mg: number | null;
};

type Targets = {
  waterEnabled: boolean;
  water_ml?: number;
  caffeine_mg?: number;
  calories?: number;
  protein?: number;
  fat?: number;
  carbohydrates?: number;
};

export function nutritionTargets(profile: NutritionProfile, today: string): Targets {
  const birth = profile.birth_date;
  const age = /^\d{4}-\d{2}-\d{2}$/.test(birth)
    ? Math.max(0, Number(today.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(today.slice(5) < birth.slice(5)))
    : 0;
  const weight = Number(profile.current_weight_kg);
  const height = Number(profile.height_cm);
  const activity = activityMultipliers[profile.activity_level];
  const adjustment = calorieAdjustments[profile.nutrition_goal];
  const enoughForDrinks = weight >= 20 && weight <= 500;
  const water_ml = profile.water_target_override_ml ?? (enoughForDrinks ? Math.min(3000, Math.round(weight * 30)) : undefined);
  const caffeine_mg = profile.caffeine_limit_override_mg ??
    (enoughForDrinks && age >= 18 ? Math.min(400, Math.floor(weight * 57 / 10)) : undefined);

  const base = { waterEnabled: profile.water_tracking_enabled === true, water_ml, caffeine_mg };
  if (!weight || !height || !Number(profile.starting_weight_kg) || !age || !activity || adjustment === undefined) {
    return {
      ...base,
      calories: profile.calorie_target_override ?? undefined,
      protein: profile.protein_target_override ?? undefined,
      carbohydrates: profile.carbohydrate_target_override ?? undefined,
      fat: profile.fat_target_override ?? undefined,
    };
  }

  const bmr = Math.round(10 * weight + 6.25 * height - 5 * age + (profile.calculation_sex === "male" ? 5 : -161));
  const dailyCalories = profile.calorie_target_override ?? Math.max(1200, Math.round(bmr * activity) + adjustment);
  const protein = Math.round(profile.protein_target_override ?? weight * (profile.protein_per_kg ?? 2));
  const fat = Math.round(profile.fat_target_override ?? weight * 0.8);
  const carbohydrates = Math.round(profile.carbohydrate_target_override ?? Math.max(0, dailyCalories - protein * 4 - fat * 9) / 4);
  return { ...base, calories: Math.round(dailyCalories), protein, fat, carbohydrates };
}
