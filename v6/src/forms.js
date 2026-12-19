/* ============================================================
   forms.js - The six LOMAMO paper-form mappings and trial-report amendments.

   The paper form remains the primary field record. This module lets a
   caregiver or an administrative assistant enter the same fields, keeps a
   draft, submits it for verification and prints a branded copy that matches
   the paper layout, including the printed numbering gaps and the
   "Page 4 of 3" anomaly on the minor assessment form.

   Nothing is inferred. A field that was not on the supplied scan is not
   invented: the form says so, and the record carries a data-quality note.
   ============================================================ */

const FORM_KINDS = {
  patient_assessment: {
    id:'patient_assessment', code:'LMMK 001', formNo:'LMMK 001',
    title:'LOMAMO Patient Assessment Form', short:'Patient assessment',
    pages:4, verifiedBy:'form.verify',
    source:'LOMAMO PATIENT ASSESSMENT FORM.pdf, 4 pages, edited 11 December 2025',
    notes:['Fields follow the supplied four-page scan exactly.'],
    subtitle:'LOVE MATTERS MOST MINISTRY KISUMU'
  },
  minor_assessment: {
    id:'minor_assessment', code:'LMMK 004', formNo:'LMMK 004',
    title:'LOMAMO Minor Child Assessment / Intake Form', short:'Minor assessment',
    pages:4, verifiedBy:'form.verify',
    source:'LOMAMO MINOR ASSESSMENT FORM.pdf, 4 pages, edited 19 July 2022-P',
    notes:['The paper copy prints "Page 4 of 3" on its last page. The reproduction keeps that anomaly; this system records four pages.'],
    subtitle:'LOVE MATTERS MOST MINISTRY KISUMU'
  },
  home_visit: {
    id:'home_visit', code:'LMMK-', formNo:'LMMK-',
    title:'LOMAMO Home Visit Form', short:'Home visit',
    pages:2, verifiedBy:'form.verify',
    source:'LOMAMO HOME VISIT FORM.pdf, 2 pages, edited 1 July 2024',
    notes:['The form number is printed as "LMMK-" with no number on the supplied scan.'],
    subtitle:''
  },
  hospital_outpatient: {
    id:'hospital_outpatient', code:'LMMK 020', formNo:'LMMK 020',
    title:'LOMAMO Outpatient Hospital Visit Form', short:'Hospital outpatient',
    pages:2, verifiedBy:'form.verify',
    source:'LOMAMO HOSPITAL OUTPATIENT VISIT FORM.pdf, 2 pages, edited 19 July 2022-P',
    notes:['The supplied scan numbers its second page 10, 12, 13 and 14. Questions 6 to 9 and 11 are not on the scan and have not been invented.'],
    subtitle:''
  },
  hospital_inpatient: {
    id:'hospital_inpatient', code:'LMMK 020', formNo:'LMMK 020',
    title:'LOMAMO Inpatient Hospital Visit Form', short:'Hospital inpatient',
    pages:2, verifiedBy:'form.verify',
    source:'LOMAMO HOSPITAL INPATIENT VISIT FORM.pdf, 2 pages, edited 1 July 2024',
    notes:['The supplied scan jumps from question 6 to 9 and has no question 7, 8 or 11. They have not been invented.',
           'Both hospital forms share the printed number LMMK 020. They are separate records here.'],
    subtitle:''
  },
  discharge: {
    id:'discharge', code:'DISCHARGE', formNo:'',
    title:'Patient Discharge Form', short:'Discharge',
    pages:2, verifiedBy:'form.verify',
    source:'LOMAMO PATIENT DISCHARGE FORM.pdf, 1 page supplied; the form prints "Page 1 of 2"',
    notes:['Only page 1 of 2 was supplied. Page 2 is not in the upload and has not been invented; the record is marked PARTIAL.'],
    subtitle:'THIS FORM IS TO BE PREPARED IN ADVANCE OF PATIENT DISCHARGE VISIT',
    partial:true
  }
};

const YESNO  = ['Yes','No'];
const YNN    = ['Yes','No','N/A'];
const SEX    = ['Male','Female'];
const MARITAL= ['Married','Single','Widowed','Separated'];
const FREQ   = ['Every week','Every other week','Food ONLY','Medical ONLY'];
const ARVS   = ['TDL','CTX','Lamivudine','Zidovudine','Efavirenz','Tenofovir','ACT','3CT','Aluvir'];
const EXTRA  = ['Bible','Saved','Equipment','Blanket','Mattress','Mackintosh'];

/* A field: {k:key, l:label, t:type, o:options, req:required, hint, half}
   Types: text, date, number, area, select, radio, checks, textarea, computed */
function F(k,l,t='text',o={}){ return {k,l,t,...o}; }

const FORM_SPECS = {
  patient_assessment: [
    { page:1, section:'Assessment', fields:[
      F('assessmentDate','Assessment date','date',{req:true,half:true}),
      F('intakeDate','Intake date','date',{half:true}),
      F('reintakeDate','Re-intake date','date',{half:true}),
      F('referredBy','Referred by','text',{half:true}),
      F('referralDate','Referral date','date',{half:true}),
      F('name','Patient name','text',{req:true,full:true}),
      F('photoTaken','Photo taken','select',{o:YESNO}),
      F('sex','Sex','select',{o:SEX}),
      F('age','Age (years)','number',{min:0,max:120,half:true}),
      F('weightKg','Weight (kg)','number',{min:0.5,max:250,step:'0.1',half:true}),
      F('heightCm','Height (cm)','number',{min:30,max:250,step:'0.1',half:true}),
      F('bmi','Recorded BMI (provenance unverified)','number',{min:0.1,step:'0.1',half:true,hint:'Enter only if recorded on the source; older values may have been calculated automatically. Verify with a clinician.'}),
      F('education','Education history','text',{full:true}),
      F('phones','Phone numbers','text',{half:true}),
      F('idNumber','ID number','text',{half:true}),
      F('areaLocation','Area / location','area',{req:true})
    ]},
    { page:1, section:'Family', fields:[
      F('maritalStatus','Marital status','select',{o:MARITAL}),
      F('spouseName','Spouse name','text',{half:true}),
      F('spouseId','Spouse ID number','text',{half:true}),
      F('child1','Child 1 (name / age / HIV pos or neg / vaccinated)','text',{full:true}),
      F('child2','Child 2','text',{full:true}),
      F('child3','Child 3','text',{full:true}),
      F('child4','Child 4','text',{full:true}),
      F('totalPersonsHome','Total persons living in the home today','number',{min:0,max:40,half:true}),
      F('relationship','Relationship','text',{half:true})
    ]},
    { page:1, section:'Physical health', fields:[
      F('chiefComplaints','Chief complaints and duration','textarea',{req:true,full:true}),
      F('doctorDiagnosis','Doctor diagnosis','text',{half:true}),
      F('lastSawDoctor','Date last saw doctor','date',{half:true})
    ]},
    { page:2, section:'Treatment', fields:[
      F('currentTreatment','Current treatment','text',{half:true}),
      F('medicationsToDate','Medications up to date','text',{half:true}),
      F('chronicDiagnosed','Date chronic condition was diagnosed','date',{half:true})
    ]},
    { page:2, section:'HIV information', fields:[
      F('hivPositive','HIV positive','select',{o:YESNO}),
      F('dateConfirmed','Date HIV confirmed','date',{half:true}),
      F('dateMedsStarted','Date HIV medication started','date',{half:true}),
      F('cardNumber','Card number','text',{half:true}),
      F('clinicName','Clinic name','text',{half:true}),
      F('arvs','ARVs in use','checks',{o:ARVS,full:true}),
      F('otherArvMeds','List other medications','text',{full:true}),
      F('septrin','Septrin','select',{o:YESNO,half:true}),
      F('takingMedsCorrectly','Taking medication correctly','select',{o:YESNO,half:true}),
      F('medicationSchedule','Medication schedule','text',{half:true})
    ]},
    { page:2, section:'TB information', fields:[
      F('tbDiagnosis','TB diagnosis','select',{o:YESNO}),
      F('tbDiagnosisDate','TB diagnosis date','date',{half:true}),
      F('tbType','Type','select',{o:['Pulmonary','Extrapulmonary']}),
      F('pmhTb','Past medical history of TB','select',{o:YESNO,half:true}),
      F('tbMedication','TB medication prescribed','text',{full:true}),
      F('tbStarted','TB medication started','date',{half:true}),
      F('takingTbProperly','Taking TB medication properly','select',{o:YESNO,half:true})
    ]},
    { page:2, section:'Allergies and hospitalisation', fields:[
      F('medicationAllergies','Medication allergies','select',{o:YESNO}),
      F('allergyList','If yes, list the allergies','text',{full:true}),
      F('hospitalised','Ever hospitalised','select',{o:YESNO,half:true}),
      F('hospitalName','Hospital name','text',{half:true}),
      F('hospitalDiagnosis','Diagnosis','text',{full:true}),
      F('dateAdmitted','Date admitted','date',{half:true}),
      F('daysInHospital','Number of days in hospital','number',{min:0,half:true}),
      F('dischargePapers','Discharge papers or letter','select',{o:YESNO,half:true}),
      F('hospitalDischargeDate','Discharge date','date',{half:true})
    ]},
    { page:2, section:'Wound care', fields:[
      F('woundBegan','Date the wound began','date',{half:true}),
      F('woundLocation','Wound location','text',{half:true}),
      F('doctorSeenWound','Patient has seen a doctor about the wound','select',{o:YESNO}),
      F('woundPicture','Wound picture taken','select',{o:YESNO,half:true}),
      F('woundDoctorDiagnosis','Doctor diagnosis','text',{full:true})
    ]},
    { page:3, section:'Wound treatment and schedule', fields:[
      F('woundTreatmentPrescribed','Medication or dressings prescribed and used','select',{o:YESNO}),
      F('woundMeds','List medications','text',{full:true}),
      F('tetanusRabies','Vaccinated against tetanus or rabies','select',{o:YESNO,half:true}),
      F('visitationSchedule','Visitation schedule','select',{o:['Every week (EW)','Every other week (EOW)']}),
      F('foodBag','Food bag','select',{o:YESNO,half:true}),
      F('foodBagType','Bag type','select',{o:['Family bag','Couple bag','Normal bag'],half:true}),
      F('livingSituation','Living situation','select',{o:['Rental','Own home']}),
      F('costSharing','Financial situation: cost sharing','select',{o:YESNO,half:true})
    ]},
    { page:3, section:'NHIF', fields:[
      F('nhif','NHIF','select',{o:YESNO,half:true}),
      F('nhifRegistration','Registration','select',{o:YESNO,half:true}),
      F('nhifNumber','NHIF number','text',{half:true}),
      F('nhifRegDate','Registration date','date',{half:true}),
      F('nhifSponsored','Sponsored by another organisation for NHIF','text',{full:true,hint:'Yes, with the organisation name'}),
      F('nhifHospital','NHIF hospital assignment','select',{o:['JOOTRH','KCH','Other']}),
      F('nhifHospitalOther','If other, name the facility','text',{half:true})
    ]},
    { page:3, section:'Spiritual health', fields:[
      F('religion','Religious affiliation','text',{half:true}),
      F('church','Church attending','text',{half:true}),
      F('saved','Saved','select',{o:YESNO,half:true}),
      F('hasBible','Has a Bible','select',{o:YESNO,half:true}),
      F('wantsBible','Wants a Bible','select',{o:YESNO,half:true}),
      F('bibleLanguage','Language for Bible','text',{half:true}),
      F('notes','Additional notes','textarea',{full:true})
    ]},
    { page:4, section:'Consent and signatures', fields:[
      F('policyExplained','LOMAMO policies explained to the patient and family by','text',{full:true,hint:'Name of the person who explained them'}),
      F('photoConsent','Patient authorises photographs, video and story use','select',{o:YESNO}),
      F('patientSignature','Patient name and signature','text',{full:true}),
      F('guardianSignature','Signed by patient or guardian','text',{full:true}),
      F('rep1Name','Name of LOMAMO representative 1','text',{half:true}),
      F('rep1Signature','Signature of representative 1','text',{half:true}),
      F('rep2Name','Name of LOMAMO representative 2','text',{half:true}),
      F('rep2Signature','Signature of representative 2','text',{half:true}),
      F('dateSigned','Date signed','date',{half:true}),
      F('dataEnteredBy','Data entered by (name and date)','text',{half:true})
    ]}
  ],

  minor_assessment: [
    { page:1, section:'Assessment', fields:[
      F('assessmentDate','Assessment date','date',{req:true,half:true}),
      F('intakeDate','Intake date','date',{half:true}),
      F('reintakeDate','Re-intake date','date',{half:true}),
      F('areaLocation','Area / location','area',{req:true,half:true}),
      F('name','Child name','text',{req:true,full:true}),
      F('photoTaken','Photo taken','select',{o:YESNO,half:true}),
      F('sex','Sex','select',{o:SEX,half:true}),
      F('age','Age (years)','number',{min:0,max:17,half:true}),
      F('weightKg','Weight (kg)','number',{min:0.5,max:120,step:'0.1',half:true}),
      F('heightCm','Height (cm)','number',{min:30,max:220,step:'0.1',half:true}),
      F('birthCertificate','Birth certificate','select',{o:YESNO,half:true}),
      F('birthCertCopy','Birth certificate copy','select',{o:YESNO,half:true}),
      F('immunisationCardCopy','Immunisation card copy','select',{o:YESNO,half:true})
    ]},
    { page:1, section:'Family and guardian', fields:[
      F('parentName','Parent or guardian name','text',{req:true,half:true}),
      F('parentId','Parent or guardian ID number','text',{half:true}),
      F('maritalStatus','Marital status','select',{o:MARITAL}),
      F('spouseName','Spouse name','text',{half:true}),
      F('spouseId','Spouse ID number','text',{half:true}),
      F('childrenHousehold','Children in the household','textarea',{full:true,hint:'Names and ages'}),
      F('schedule','LOMAMO schedule','select',{o:['Every week (EW)','Every other week (EOW)']}),
      F('foodBag','Food bag','select',{o:['Family bag'],half:true}),
      F('extraMilk','Extra food: milk','number',{min:0,half:true}),
      F('extraPorridge','Extra food: porridge','number',{min:0,half:true}),
      F('extraFruit','Extra food: fruit','number',{min:0,half:true}),
      F('livingSituation','Parent living situation','select',{o:['Rental','Own home'],half:true}),
      F('costSharing','Financial situation: cost sharing','select',{o:YESNO,half:true})
    ]},
    { page:1, section:'NHIF', fields:[
      F('nhif','NHIF','select',{o:YESNO,half:true}),
      F('nhifRegistration','Registration','select',{o:YESNO,half:true}),
      F('shifNumber','SHIF number','text',{half:true}),
      F('nhifRegDate','Registration date','date',{half:true}),
      F('nhifSponsored','Sponsored by another organisation for NHIF','text',{full:true,hint:'Yes, with the organisation name'}),
      F('nhifHospital','NHIF hospital assignment','select',{o:['Russia','KCH','Other']}),
      F('nhifHospitalOther','If other, name the facility','text',{half:true})
    ]},
    { page:2, section:'Physical health', fields:[
      F('chiefComplaint','Chief complaint and duration','textarea',{req:true,full:true}),
      F('doctorDiagnosis','Doctor diagnosis','text',{half:true}),
      F('lastSawDoctor','Date last saw doctor','date',{half:true}),
      F('treatmentPlan','Treatment plan','text',{full:true}),
      F('medicationsToDate','Medications up to date','text',{full:true})
    ]},
    { page:2, section:'HIV information', fields:[
      F('hivPositive','HIV positive','select',{o:YESNO}),
      F('dateConfirmed','Date HIV confirmed','date',{half:true}),
      F('dateMedsStarted','Date HIV medication started','date',{half:true}),
      F('cardNumber','Card number','text',{half:true}),
      F('clinicName','Clinic name','text',{half:true}),
      F('arvs','ARVs in use','checks',{o:ARVS,full:true}),
      F('otherArvMeds','List other medications','text',{full:true}),
      F('septrin','Septrin','select',{o:YESNO,half:true}),
      F('takingMedsCorrectly','Taking medication correctly','select',{o:YESNO,half:true}),
      F('medicationSchedule','Medication schedule','text',{half:true})
    ]},
    { page:2, section:'TB information', fields:[
      F('tbDiagnosis','TB diagnosis','select',{o:YESNO}),
      F('tbType','Type','select',{o:['Pulmonary','Extrapulmonary']}),
      F('pmhTb','Past medical history of TB','select',{o:YESNO,half:true}),
      F('tbDiagnosisDate','TB diagnosis date','date',{half:true}),
      F('tbMedication','TB medication prescribed','text',{full:true}),
      F('tbStarted','TB medication started','date',{half:true}),
      F('takingTbProperly','Taking TB medication properly','select',{o:YESNO,half:true})
    ]},
    { page:2, section:'Allergies and hospitalisation', fields:[
      F('medicationAllergies','Medication allergies','select',{o:YESNO}),
      F('allergyList','If yes, list the allergies','text',{full:true}),
      F('hospitalised','Ever hospitalised','select',{o:YESNO,half:true}),
      F('hospitalName','Hospital name','text',{half:true}),
      F('hospitalDiagnosis','Diagnosis','text',{full:true}),
      F('dateAdmitted','Date admitted','date',{half:true}),
      F('daysInHospital','Number of days in hospital','number',{min:0,half:true}),
      F('dischargePapers','Discharge papers or letter','select',{o:YESNO,half:true}),
      F('hospitalDischargeDate','Discharge date','date',{half:true})
    ]},
    { page:3, section:'Wound care', fields:[
      F('woundBegan','Date the wound began','date',{half:true}),
      F('woundLocation','Wound location','text',{half:true}),
      F('doctorSeenWound','Patient has seen a doctor about the wound','select',{o:YESNO}),
      F('woundPicture','Wound picture taken','select',{o:YESNO,half:true}),
      F('woundDoctorDiagnosis','Doctor diagnosis','text',{full:true}),
      F('woundTreatment','Treatment prescribed','select',{o:YESNO,half:true})
    ]},
    { page:3, section:'Family spiritual health and school', fields:[
      F('religion','Religious affiliation','text',{half:true}),
      F('church','Church attending','text',{half:true}),
      F('saved','Saved','select',{o:YESNO,half:true}),
      F('hasBible','Has a Bible','select',{o:YESNO,half:true}),
      F('wantsBible','Wants a Bible','select',{o:YESNO,half:true}),
      F('bibleLanguage','Language for Bible','text',{half:true}),
      F('schoolName','Child school name','text',{half:true}),
      F('schoolContact','School contact and number','text',{half:true}),
      F('notes','Additional notes','textarea',{full:true})
    ]},
    { page:4, section:'Consent and signatures', fields:[
      F('policyExplained','Policies explained to the family or guardian by','text',{full:true}),
      F('photoConsent','Guardian authorises photographs and story use','select',{o:YESNO}),
      F('patientSignature','Child name','text',{full:true}),
      F('parentNameSign','Parent or guardian name','text',{full:true}),
      F('parentSignature','Parent or guardian signature','text',{full:true}),
      F('rep1Name','Name of LOMAMO representative 1','text',{half:true}),
      F('rep1Signature','Signature of representative 1','text',{half:true}),
      F('rep2Name','Name of LOMAMO representative 2','text',{half:true}),
      F('rep2Signature','Signature of representative 2','text',{half:true}),
      F('dateSigned','Date signed','date',{half:true}),
      F('dataEnteredBy','Data entered by (name and date)','text',{half:true})
    ]}
  ],

  home_visit: [
    { page:1, section:'Visit & Dual Caregiver Team (Trial Report Standard)', fields:[
      F('visitDate','Today\'s date','date',{req:true,half:true}),
      F('lastVisitDate','Last visit date','date',{half:true}),
      F('contact','Patient contact information','text',{half:true}),
      F('caregiverName','Visiting Caregiver 1 name','text',{req:true,half:true}),
      F('caregiverSignature','Visiting Caregiver 1 signature','text',{half:true}),
      F('caregiver2Name','Visiting Caregiver 2 (co-visiting partner) name','text',{half:true,hint:'Trial Report rule: record both visiting caregivers in the pair'}),
      F('caregiver2Signature','Visiting Caregiver 2 signature','text',{half:true}),
      F('atHome','1. Patient at home','select',{o:YESNO,req:true,half:true}),
      F('weightVisitCycle','Recorded weight-check context','select',{o:['Scheduled 3rd-visit weigh-in','Clinical concern weigh-in','Not a 3rd-visit weigh-in day'],half:true,hint:'Legacy schedule terminology requires qualified clinical review; do not infer a due date from this form.'}),
      F('weightKg','Weight today (kg)','number',{min:0.5,max:250,step:'0.1',half:true}),
      F('heightCm','Height recorded on source (cm)','number',{min:30,max:250,step:'0.1',half:true}),
      F('bmi','Recorded BMI (provenance unverified)','number',{min:0.1,step:'0.1',half:true,hint:'Enter only if recorded on the source; older values may have been calculated automatically. Verify with a clinician.'}),
      F('conditionToday','2. Describe the patient\'s condition today and comments shared by the patient','textarea',{req:true,full:true}),
      F('healthRisks','3. Any health risks such as communicable or highly infectious disease to the patient','select',{o:YESNO}),
      F('riskExplain','If yes, explain','textarea',{full:true,showWhen:'healthRisks=Yes'}),
      F('referred','4. Has the patient been referred to clinic or hospital','select',{o:YESNO}),
      F('whereReferred','Where referred to','text',{half:true,showWhen:'referred=Yes'}),
      F('referralReasons','Reasons','text',{half:true,showWhen:'referred=Yes'}),
      F('coveredByLomamo','Covered by LOMAMO','select',{o:YESNO,half:true,showWhen:'referred=Yes'}),
      F('otherDrugs','5. Does the patient take any drugs other than prescribed ARVs or TB medication','select',{o:YESNO,hint:'Vitamins are not drugs'}),
      F('otherDrugsExplain','If yes, explain','textarea',{full:true,showWhen:'otherDrugs=Yes'}),
      F('arvsAsPrescribed','6. Is the patient taking the ARVs as prescribed','select',{o:YNN,half:true}),
      F('arvList','List ARV medications currently taking','text',{full:true})
    ]},
    { page:2, section:'Medication & Adherence Skip Logic', fields:[
      F('tbMeds','7. Is the patient taking the TB medication as prescribed','select',{o:YNN,half:true}),
      F('medicationDefault','8. Is the patient in medication default','select',{o:YESNO,half:true}),
      F('medsCounted','Meds counted','select',{o:YESNO,half:true,showWhen:'medicationDefault=Yes'}),
      F('daysInDefault','How many days or pills in default','number',{min:0,half:true,showWhen:'medicationDefault=Yes'}),
      F('defaultNumber','Number of defaults','select',{o:['1st time','2nd time','3rd time','Dismissal from programme'],showWhen:'medicationDefault=Yes'}),
      F('woundCareNeeded','9. Wound care: patient needs wound care','select',{o:YNN,half:true}),
      F('materialsLeft','Materials left for patient to dress wound','select',{o:YESNO,half:true,showWhen:'woundCareNeeded=Yes'}),
      F('dressingsLeft','Number of dressings left','number',{min:0,half:true,showWhen:'woundCareNeeded=Yes'}),
      F('salineLeft','Saline left','select',{o:YESNO,half:true,showWhen:'woundCareNeeded=Yes'}),
      F('salineQty','How many saline','number',{min:0,half:true,showWhen:'woundCareNeeded=Yes'}),
      F('woundPhotoTaken','Current picture of wound taken','select',{o:YESNO,half:true,showWhen:'woundCareNeeded=Yes'}),
      F('photoSent','Sent to office','select',{o:YESNO,half:true,showWhen:'woundCareNeeded=Yes'})
    ]},
    { page:2, section:'Food Bag and Multivitamin Record', fields:[
      F('foodBagDelivered','10. Food bag delivered','select',{o:['Normal bag','Couple bag','Family bag','Special bag','None'],half:true,hint:'Normal/Couple -> Bag 1 (BG1); Family -> Bag 2 (BG2); Clinical diet -> Special bag (SPB)'}),
      F('foodBagCode','Food bag type (master register code)','select',{o:['BG1','BG2','SPB','None'],half:true,
        hint:'BG1 = Bag 1 (normal/couple), BG2 = Bag 2 (family), SPB = Special dietary bag.'}),
      F('specialBagDetail','Special dietary bag specification (if Special bag)','text',{half:true,showWhen:'foodBagDelivered=Special bag',hint:'e.g. Diabetic millet/oats, renal low-sodium, high-protein'}),
      F('foodBagExtra','Extra','text',{half:true}),
      F('personsSharing','Current number of persons living in the home sharing food bag contents','number',{min:0,half:true}),
      F('changeFromLastVisit','Is this a change from the last visit','select',{o:YESNO,half:true}),
      F('multivitaminsGiven','11. Multivitamins given','select',{o:YESNO,half:true,hint:'Record the source information; issuing does not establish adherence. Follow the clinically approved plan.'}),
      F('multivitaminDate','Date last multivitamins were given','date',{half:true}),
      F('multivitaminDays','Course duration (days)','select',{o:['7 days (Trial standard)','14 days','30 days'],hint:'Legacy options are not validated treatment guidance; verify the prescribed course.',half:true,showWhen:'multivitaminsGiven=Yes'}),
      F('takingMultivitamins','Taking the multivitamins','select',{o:YNN,half:true}),
      F('multivitaminAdherence','Taking multivitamins consistently and as intended','select',{o:YNN,half:true}),
      F('multivitaminsRemaining','Multivitamins still remaining from previous issue','select',{o:YNN,half:true}),
      F('multivitaminExpectedUntil','Recorded course end (provenance unverified)','date',{half:true,hint:'Older dates may have been calculated automatically; verify against the source and clinical plan.'}),
      F('frequencyStatus','12. Home visit frequency','select',{o:['Same','Change frequency'],half:true}),
      F('frequencyChoice','Frequency chosen','select',{o:FREQ,half:true})
    ]},
    { page:2, section:'Hygiene bag', fields:[
      F('hygieneQuarter','13. Hygiene bag delivered','select',{o:['March','June','September','December','Not this visit']}),
      F('fullContents','Full content given','select',{o:YESNO,half:true}),
      F('extraWaterGuard','Extra Water Guard','select',{o:YESNO,half:true}),
      F('waterGuardQty','How many','number',{min:0,half:true}),
      F('waterGuardDate','Date given','date',{half:true}),
      F('newPatientSupplies','New patient: soap or Water Guard given','select',{o:YESNO,half:true}),
      F('newPatientQty','Quantity','number',{min:0,half:true}),
      F('extraInfo','Extra information','checks',{o:EXTRA,full:true}),
      F('caregiverRecommendation','Caregiver recommendation','textarea',{req:true,full:true}),
      F('dataEnteredBy','Data entered by','text',{half:true}),
      F('dataEnteredDate','Date entered','date',{half:true})
    ]},
    /* Costs registered at the visit. These are the master register's own cost
       columns (EA transport in and out of hospital, EB medication, EC transport,
       ED outpatient, EE SHIF, EG-EJ in-patient 1 to 4) captured where the care
       actually happens, so the cost-per-patient engine can attribute them to
       this patient, this ministry area and this month. */
    { page:2, section:'Costs registered at this visit (KES)', fields:[
      F('hospitalFees','Hospital fees paid at this visit','number',{min:0,half:true}),
      F('transportCost','Transport cost (patient in and out of hospital)','number',{min:0,half:true}),
      F('medicationCost','Medication cost','number',{min:0,half:true}),
      F('outPatientCost','Out-patient cost','number',{min:0,half:true}),
      F('shifCost','SHIF / SHA contribution','number',{min:0,half:true}),
      F('inPatientCost','In-patient cost','number',{min:0,half:true}),
      F('foodBagCost','Food bag cost, if a receipt exists','number',{min:0,half:true,
        hint:'Leave empty to price the bag from the unit cost standard set by Finance.'}),
      F('hygienePacks','Hygiene packs given','number',{min:0,half:true}),
      F('costNote','Cost note','text',{full:true,hint:'Receipt reference, who paid, and anything Finance should know.'})
    ]}
  ],

  hospital_outpatient: [
    { page:1, section:'Visit', fields:[
      F('visitDate','Today\'s date','date',{req:true,half:true}),
      F('contact','Patient contact information','text',{half:true}),
      F('hospital','Hospital','text',{req:true,full:true}),
      F('reason','1. Reason for hospital visit','text',{req:true,full:true}),
      F('diagnosis','A. Diagnosis','text',{full:true}),
      F('treatmentPlan','B. Treatment plan','text',{full:true}),
      F('conditionToday','2. Describe the patient\'s condition today','textarea',{full:true}),
      F('patientComments','3. Patient\'s comments shared today with the caregiver','textarea',{full:true}),
      F('medicationGiven','4. What prescribed medication was given to the patient','text',{full:true}),
      F('medsToBuy','a) To be bought by the patient','text',{full:true}),
      F('testsToDo','b) Tests to be done by the patient','text',{full:true}),
      F('referredSpecialist','5. Has the patient been referred to a specialist','select',{o:YESNO,half:true}),
      F('specialistWhy','If yes, please explain why','text',{full:true})
    ]},
    { page:2, section:'Printed page 2 (questions 6 to 9 and 11 are not on the supplied scan)', fields:[
      F('issuesAtHome','10. Issues at home to prevent continued healing and success','select',{o:YESNO,half:true}),
      F('issuesDescribe','Describe','textarea',{full:true}),
      F('foodBagOnDischarge','12. Food bag requirement when discharged','select',{o:['Family bag','Couple bag','Normal bag','None']}),
      F('visitFrequency','13. Home visit frequency','select',{o:FREQ}),
      F('investigations','14a. Amount spent: investigations (laboratory tests, X-rays, ultrasound)','text',{full:true}),
      F('investigationAmount','Investigations amount (KES)','number',{min:0,half:true}),
      F('medicationSpend','14b. Amount spent: medications','text',{full:true}),
      F('medicationAmount','Medications amount (KES)','number',{min:0,half:true}),
      F('additionalInfo','Additional information','textarea',{full:true}),
      F('caregiverName','Caregiver name','text',{half:true}),
      F('caregiverSignature','Caregiver signature','text',{half:true}),
      F('dateSigned','Date','date',{half:true}),
      F('dataEnteredBy','Data entered by','text',{half:true}),
      F('dataEnteredDate','Date entered','date',{half:true})
    ]}
  ],

  hospital_inpatient: [
    { page:1, section:'Admission', fields:[
      F('visitDate','Today\'s date','date',{req:true,half:true}),
      F('contact','Patient contact information','text',{half:true}),
      F('hospital','Hospital','text',{req:true,half:true}),
      F('admissionDate','Date of admission','date',{half:true}),
      F('daysAdmitted','Days admitted in the hospital','number',{min:0,half:true}),
      F('reason','1. Reason for hospital admission','text',{req:true,full:true}),
      F('diagnosis','A. Diagnosis','text',{full:true}),
      F('treatmentPlan','B. Treatment plan','text',{full:true}),
      F('conditionToday','2. Describe the patient\'s condition today','textarea',{full:true}),
      F('patientComments','3. Patient\'s comments shared today with the caregiver','textarea',{full:true}),
      F('whatGiven','4. What was given to the patient','text',{full:true}),
      F('specialEquipment','5. Special equipment needed when the patient is discharged','select',{o:YESNO,half:true}),
      F('equipmentCost','Cost (KES)','number',{min:0,half:true}),
      F('equipmentRequest','6. Request for special equipment submitted for approval','select',{o:YESNO,half:true})
    ]},
    { page:2, section:'Printed page 2 (questions 7, 8 and 11 are not on the supplied scan)', fields:[
      F('referredSpecialist','9. Has the patient been referred to a specialist','select',{o:YESNO,half:true}),
      F('specialistWhy','If yes, please explain why','text',{full:true}),
      F('issuesAtHome','10. Issues at home to prevent continued healing and success','select',{o:YESNO,half:true}),
      F('issuesDescribe','Describe','textarea',{full:true}),
      F('foodBagOnDischarge','12. Food bag requirement when discharged','select',{o:['Family bag','Couple bag','Normal bag','None']}),
      F('visitFrequency','13. Home visit frequency','select',{o:FREQ}),
      F('additionalInfo','Additional information','textarea',{full:true}),
      F('caregiverName','Caregiver name','text',{half:true}),
      F('caregiverSignature','Caregiver signature','text',{half:true}),
      F('dateSigned','Date','date',{half:true}),
      F('dataEnteredBy','Data entered by','text',{half:true}),
      F('dataEnteredDate','Date entered','date',{half:true})
    ]}
  ],

  discharge: [
    { page:1, section:'Patient Discharge Protocol (Physical Hard Copy -> County Admin Entry)', fields:[
      F('dischargeDate','Date','date',{req:true,half:true}),
      F('residentialArea','Residential area','area',{req:true,half:true}),
      F('hivCardNumber','HIV / CCC card number','text',{half:true}),
      F('nhif','SHA / SHIF (formerly NHIF) active','select',{o:YESNO,half:true}),
      F('lastPaymentDate','SHA / NHIF last payment date','date',{half:true}),
      F('intakeDate','Intake date','date',{half:true}),
      F('repeatPatient','Repeat patient','select',{o:YESNO,half:true}),
      F('daysInProgram','Days in programme','number',{min:0,half:true}),
      F('reasonDischarge','1. Reason the patient is being discharged','textarea',{req:true,full:true}),
      F('completedCycle','2. Patient completed the programme cycle','select',{o:YESNO,half:true}),
      F('otherPrograms','3. Attending any other assistance programmes at time of discharge','select',{o:YESNO,half:true}),
      F('otherProgramsDetail','If yes, which programmes and for how long','textarea',{full:true,showWhen:'otherPrograms=Yes'}),
      F('believer','4. Spiritual growth: believer','select',{o:YESNO,half:true}),
      F('convertedDuring','Converted during LOMAMO','select',{o:YESNO,half:true}),
      F('orphansPrevented','5. Number of orphans prevented','number',{min:0,half:true}),
      F('advisoryFlag','Caregiver discharge advisory / returning-patient watchlist','select',{o:['Clear - No advisory','Watchlist - Caregiver advisory','High Alert - Policy / conduct breach'],half:true}),
      F('advisoryReason','If flagged, advisory reason & guidance for future returning-patient check','textarea',{full:true}),
      F('patientSignature','Discharged patient name and signature (on physical hard copy)','text',{full:true}),
      F('caregiverName','Caregiver name','text',{half:true}),
      F('caregiverSignature','Caregiver signature','text',{half:true}),
      F('coordinatorName','Coordinator name','text',{half:true}),
      F('coordinatorSignature','Coordinator signature','text',{half:true}),
      F('dateSigned','Date signed','date',{half:true}),
      F('scannedPagesCount','Scanned physical pages uploaded (all signed pages)','number',{min:1,max:10,half:true}),
      F('dataEnteredBy','Data entered by (County Admin Assistant)','text',{half:true}),
      F('dataEnteredDate','Date entered','date',{half:true})
    ]}
  ]
};

/* Trial-report amendments to the scanned home sheet. These are explicit
   changes, not a claim that a reconstructed screen is a facsimile. */
const TRIAL_ARVS=['Abacavir (ABC)','Lamivudine (3TC)','Dolutegravir (DTG)','Tenofovir Disoproxil Fumarate (TDF)','Tenofovir Alafenamide (TAF)','Zidovudine (AZT / ZDV)','Emtricitabine (FTC)','Nevirapine (NVP)','Other'];
const homeFields=FORM_SPECS.home_visit.flatMap(s=>s.fields);
const hf=key=>homeFields.find(f=>f.k===key);
Object.assign(hf('arvList'),{t:'checks',o:TRIAL_ARVS,showWhen:'arvsAsPrescribed=Yes'});
Object.assign(hf('medsCounted'),{showWhen:undefined,o:YNN});
Object.assign(hf('medicationDefault'),{o:YNN});
Object.assign(hf('foodBagDelivered'),{hint:'Record the household bag type separately from Bag 1 or Bag 2. Special bags support dependants of an admitted patient.'});
Object.assign(hf('foodBagCode'),{o:['BG1','BG2','None'],hint:'Every household bag type, including family, couple and special, must specify Bag 1 or Bag 2.'});
Object.assign(hf('changeFromLastVisit'),{t:'computed',hint:'Calculated against the preceding submitted or verified form for this patient.'});
Object.assign(hf('multivitaminsGiven'),{o:YNN});
Object.assign(hf('frequencyChoice'),{showWhen:'frequencyStatus=Change frequency'});
Object.assign(hf('waterGuardQty'),{showWhen:'extraWaterGuard=Yes'});
Object.assign(hf('waterGuardDate'),{showWhen:'extraWaterGuard=Yes'});
const first=FORM_SPECS.home_visit[0].fields;
first.splice(first.findIndex(f=>f.k==='atHome')+1,0,
  F('absenceReason','Reason patient was not at home','select',{o:['Hospital visit or admission','Unknown','At school','Elsewhere','Hospitalised','Other'],showWhen:'atHome=No',req:true}),
  F('absenceOther','Other reason for absence','textarea',{showWhen:'atHome=No&absenceReason=Other',req:true}));
const meds=FORM_SPECS.home_visit[1].fields;
meds.splice(meds.findIndex(f=>f.k==='arvList')+1,0,F('arvOther','Other ARV medication','text',{showWhen:'arvsAsPrescribed=Yes&arvList=Other',req:true}));
meds.splice(meds.findIndex(f=>f.k==='medicationDefault'),0,meds.splice(meds.findIndex(f=>f.k==='medsCounted'),1)[0]);
meds.splice(meds.findIndex(f=>f.k==='tbMeds')+1,0,F('tbRegimen','TB medication / TPT','checks',{o:['Rifampicin','Isoniazid','Pyrazinamide','Ethambutol','Pyridoxine','TPT'],showWhen:'tbMeds=Yes'}));
meds.splice(meds.findIndex(f=>f.k==='woundCareNeeded'),0,F('hasWound','Does the patient have a wound?','select',{o:YESNO}));
const food=FORM_SPECS.home_visit[2].fields;
food.unshift(F('foodBagLeft','Food bag outcome','select',{o:['Food bag left','No food bag left'],req:true}));
food.splice(3,0,F('bagRecipient','Food bag recipient','text',{showWhen:'foodBagLeft=Food bag left',req:true}),F('recipientRelationship','Relationship to patient','text',{showWhen:'foodBagLeft=Food bag left',req:true}),F('recipientPhone','Recipient telephone (if available)','text',{showWhen:'foodBagLeft=Food bag left'}),F('recipientNoPhone','Recipient has no telephone','select',{o:YESNO,showWhen:'foodBagLeft=Food bag left'}),F('spouseName','Enrolled spouse name / identifier','text',{showWhen:'foodBagLeft=Food bag left&foodBagDelivered=Couple bag',req:true}),F('spouseAtHome','Was the spouse at home?','select',{o:YESNO,showWhen:'foodBagLeft=Food bag left&foodBagDelivered=Couple bag',req:true}));
const clinicalKeys=['weightVisitCycle','weightKg','heightCm','bmi','conditionToday','healthRisks','riskExplain','referred','whereReferred','referralReasons','coveredByLomamo','otherDrugs','otherDrugsExplain','arvsAsPrescribed','arvList','arvOther','tbMeds','tbRegimen','medicationDefault','medsCounted','daysInDefault','defaultNumber','hasWound','woundCareNeeded','materialsLeft','dressingsLeft','salineLeft','salineQty','woundPhotoTaken','photoSent'];
for(const f of FORM_SPECS.home_visit.flatMap(s=>s.fields)){
  if(['woundCareNeeded','materialsLeft','dressingsLeft','salineLeft','salineQty','woundPhotoTaken','photoSent'].includes(f.k))f.showWhen='hasWound=Yes'+(f.showWhen?'&'+f.showWhen:'');
  if(clinicalKeys.includes(f.k))f.showWhen='atHome=Yes'+(f.showWhen?'&'+f.showWhen:'');
  if(['foodBagDelivered','foodBagCode','specialBagDetail','foodBagExtra'].includes(f.k))f.showWhen='foodBagLeft=Food bag left'+(f.showWhen?'&'+f.showWhen:'');
}
function homeHouseholdChange(patientId,visitDate,count){
  if(count===''||count==null)return '';
  const previous=(DB.db.formRecords||[]).filter(r=>r.kind==='home_visit'&&['submitted','verified'].includes(r.status)&&r.patientId===patientId&&r.visitDate<visitDate&&r.data?.personsSharing!==''&&r.data?.personsSharing!=null).sort((a,b)=>b.visitDate.localeCompare(a.visitDate))[0];
  return previous?Number(previous.data.personsSharing)===Number(count)?'No':'Yes':'No previous record';
}
function formFieldVisible(expression,data){
  if(!expression)return true;
  return expression.split('&').every(part=>{const i=part.indexOf('=');return i<0||(Array.isArray(data[part.slice(0,i)])?data[part.slice(0,i)]:[String(data[part.slice(0,i)]??'').trim()]).some(v=>part.slice(i+1).split('|').includes(v));});
}

/* ---------------- helpers ---------------- */
function formSpec(kind){ return FORM_SPECS[kind]||null; }
/* Volunteer authority is a registration record, not a role label. The server
   enforces the same rule (api/index.js volunteerFormRefusal); this side only
   stops the console from offering a task the server would refuse. A CHW
   account without a dated registration naming the registrar and the covered
   areas may enter nothing, and even a registered one may enter home visits
   only - every other paper form is a facility or intake record. */
const VOLUNTEER_ROLE = 'chw';
const VOLUNTEER_KINDS = ['chv', 'chw', 'chp'];
const VOLUNTEER_FORM_KINDS = ['home_visit'];

function volunteerRegistration(user){
  if(!user || user.roleId!==VOLUNTEER_ROLE) return {restricted:false};
  const reg = user.volunteer;
  const invalid = msg => ({restricted:true, registered:false, msg, kinds:[], areas:[]});
  if(!reg || typeof reg!=='object' || Array.isArray(reg))
    return invalid('This CHW account has no volunteer registration. A coordinator must record who registered this volunteer, when, and which areas they cover before any form can be entered.');
  const kind = String(reg.kind||'').toLowerCase();
  const areas = Array.isArray(reg.areas)? reg.areas.map(String):[];
  const registeredBy = String(reg.registeredBy||'').trim();
  const registeredAt = String(reg.registeredAt||'').trim();
  if(!VOLUNTEER_KINDS.includes(kind) || kind!==VOLUNTEER_ROLE || !registeredBy || !/^\d{4}-\d{2}-\d{2}/.test(registeredAt) || !areas.length)
    return invalid('This volunteer registration is incomplete (cadre, registrar, registration date and at least one area are required). A coordinator must complete it.');
  if(reg.status!=null && String(reg.status)!=='active')
    return invalid('This volunteer registration is not active. A coordinator must reactivate it.');
  return {restricted:true, registered:true, msg:'', kinds:VOLUNTEER_FORM_KINDS.slice(), areas};
}

function formFields(kind){
  return (FORM_SPECS[kind]||[]).flatMap(s=>s.fields);
}
function formFieldMap(kind){
  const m={}; formFields(kind).forEach(f=>{m[f.k]=f;}); return m;
}

const FORMSX = {
  kinds(){ return Object.values(FORM_KINDS); },
  /* '' when this user may enter this form, otherwise the reason. Mirrors the
     server gate so the console never promises a write the server refuses. */
  volunteerBlocker(user, kind, patient){
    const reg = volunteerRegistration(user);
    if(!reg.restricted) return '';
    if(!reg.registered) return reg.msg;
    if(!reg.kinds.includes(kind)) return 'A registered CHW enters home-visit forms only. Hospital, assessment and discharge forms are entered by facility staff.';
    if(!patient || !reg.areas.includes(String(patient.areaId||''))) return 'This patient is outside the areas this volunteer registration covers.';
    if(patient.countyId && user.countyId && patient.countyId!==user.countyId) return 'This patient is outside the county this volunteer registration covers.';
    return '';
  },
  volunteerRegistration,
  /* The inpatient sheet is an inpatient-only record. The server refuses to
     attest one without an admission episode (api/index.js
     inpatientEpisodeRefusal); this answers the same question locally so the
     console refuses before writing. Entry as a draft stays possible. */
  inpatientEpisodeBlocker(kind, patientId){
    if(kind!=='hospital_inpatient') return '';
    if(typeof EPISODES==='undefined') return '';
    const g = EPISODES.inpatientOnly(DB.db, patientId);
    if(g.allowed) return '';
    return `${g.reason} Record the hospital admission episode for this patient first — facility, ward, admission date and the officer who saw the patient — then submit the inpatient sheet.`;
  },
  meta(kind){ return FORM_KINDS[kind]||null; },
  fields:formFields,

  records(user, filter={}){
    if(!RBAC.has(user,'form.view') && !RBAC.has(user,'patient.view.clinical')) return [];
    let rows = (DB.db.formRecords||[]).filter(r=>this.canSee(user,r));
    if(filter.kind) rows = rows.filter(r=>r.kind===filter.kind);
    if(filter.patientId) rows = rows.filter(r=>r.patientId===filter.patientId);
    if(filter.status) rows = rows.filter(r=>r.status===filter.status);
    if(filter.countyId) rows = rows.filter(r=>r.countyId===filter.countyId);
    if(filter.q){ const q=filter.q.toLowerCase();
      rows = rows.filter(r=>(r.patientName+' '+r.id+' '+(r.data?.name||'')).toLowerCase().includes(q)); }
    return rows.sort((a,b)=>new Date(b.enteredAt||b.createdAt)-new Date(a.enteredAt||a.createdAt));
  },

  canSee(user, rec){
    if(!rec) return false;
    const p = DB.db.patients.find(x=>x.id===rec.patientId);
    if(!p) return false;
    if(!RBAC.has(user,'form.view') && !RBAC.has(user,'patient.view.clinical')) return false;
    return RBAC.patientVisible(user, p);
  },

  /* Printing is a read, and must be authorised like one. The record *page*
     already refuses an out-of-scope record (renderFormRecord), but the
     `print-form` action used to look the record up by id and print it with no
     check at all: an id from a link, a stale tab or a hand-edited call was
     enough to render another patient's form into a printable document. These
     two functions are the only sanctioned route to a printable form, so the
     check cannot be forgotten by a future caller.
     Returns the reason rather than a bare false, so the refusal can be shown
     instead of silently doing nothing. */
  printReason(user, rec){
    if(!rec) return 'That form does not exist.';
    if(!this.canSee(user, rec)) return 'This form belongs to a patient outside your scope, or your role does not hold access to clinical forms.';
    return '';
  },
  printable(user, rec){
    const reason = this.printReason(user, rec);
    return reason ? { ok: false, rec: null, reason }
      : { ok: true, rec, reason: '' };
  },

  /* One record per form, patient and visit date. Submitting the same home
     visit twice on the same day for the same child is refused, not merged. */
  duplicate(kind, patientId, date, exceptId){
    const d = String(date||'').slice(0,10);
    return (DB.db.formRecords||[]).find(r=>r.kind===kind && r.patientId===patientId &&
      String(r.visitDate||r.data?.visitDate||r.data?.assessmentDate||'').slice(0,10)===d &&
      r.id!==exceptId && r.status!=='returned') || null;
  },

  validate(kind, data){
    const errors=[]; const f = formFieldMap(kind);
    data={...data};
    const captured={...data};for(const field of formFields(kind))if(!formFieldVisible(field.showWhen,captured))delete data[field.k];
    const val = k => (data[k]===undefined||data[k]===null)?'':String(data[k]).trim();
    const num = k => { const v=val(k); return v===''?null:Number(v); };
    formFields(kind).forEach(x=>{
      if(x.req && formFieldVisible(x.showWhen,data) && !val(x.k)) errors.push(`${x.l} is required.`);
    });
    if(kind==='home_visit'&&val('foodBagLeft')==='Food bag left'&&!['BG1','BG2'].includes(val('foodBagCode')))errors.push('Specify Bag 1 or Bag 2 for the issued bag.');
    if(val('age')!==''){
      const a=num('age');
      if(!Number.isFinite(a)||a<0||a>120) errors.push('Age must be between 0 and 120.');
      if(kind==='minor_assessment' && a>17) errors.push('The minor assessment form is for a child under 18. Use the patient assessment form for an adult.');
    }
    if(val('weightKg')!=='' && (!Number.isFinite(num('weightKg'))||num('weightKg')<=0)) errors.push('Weight must be a positive number.');
    if(val('heightCm')!=='' && (!Number.isFinite(num('heightCm'))||num('heightCm')<=0)) errors.push('Height must be a positive number.');
    if(val('bmi')!=='' && (!Number.isFinite(num('bmi'))||num('bmi')<=0)) errors.push('BMI recorded on the source must be a positive number.');
    if(val('healthRisks')==='Yes' && !val('riskExplain')) errors.push('Question 3 asks for an explanation when a health risk is recorded.');
    if(val('referred')==='Yes' && (!val('whereReferred')||!val('referralReasons'))) errors.push('Question 4 needs the place and the reason for the referral.');
    if(val('medicationAllergies')==='Yes' && !val('allergyList')) errors.push('List the medication allergies.');
    if(val('medicationDefault')==='Yes' && !val('daysInDefault')) errors.push('Record how many days or pills are in default.');
    if(val('woundCareNeeded')==='Yes' && !val('materialsLeft')) errors.push('Record whether dressing materials were left with the patient.');
    if(val('hivPositive')==='Yes' && !val('cardNumber')) errors.push('A positive HIV record needs the clinic card number.');
    if(val('specialEquipment')==='Yes' && (val('equipmentCost')===''||isNaN(num('equipmentCost')))) errors.push('Record the cost of the special equipment.');
    if(val('tbDiagnosis')==='Yes' && !val('tbType')) errors.push('Choose pulmonary or extrapulmonary TB.');
    if(val('extraWaterGuard')==='Yes' && !val('waterGuardQty')) errors.push('Record how many Water Guard sachets were given.');
    return {ok:errors.length===0, errors};
  },

  /* Save a draft. A draft is local to the device and clearly labelled. */
  saveDraft(user, {kind, id, patientId, data}){
    const meta = this.meta(kind);
    if(!meta) return {ok:false,msg:'Unknown form.'};
    const p = patientId? repo.patient(user, patientId):null;
    if(patientId && !p) return {ok:false,msg:'Patient outside your scope.'};
    if(!RBAC.assert(user,'form.create', p?{countyId:p.countyId,areaId:p.areaId}:{},false))
      return {ok:false,msg:'Your role may not enter this form.'};
    const vblock = this.volunteerBlocker(user, kind, p);
    if(vblock) return {ok:false,msg:vblock};
    let rec = id? (DB.db.formRecords||[]).find(r=>r.id===id) : null;
    if(id && (!rec || rec.patientId!==(patientId||null) || rec.kind!==kind))
      return {ok:false,msg:'Open the original form for the same patient and form type. A draft cannot relink an existing source record.'};
    if(rec && !['draft','returned'].includes(rec.status)) return {ok:false,msg:'A submitted or verified form cannot be edited. Record an amendment or await its return for correction.'};
    if(!rec){
      rec = { id:uid('frm'), kind, code:meta.code, title:meta.title,
        patientId:patientId||null, patientName:data?.name||data?.patientName||(p?p.name:''),
        countyId:p?p.countyId:user.countyId, areaId:p?p.areaId:null,
        status:'draft', data:{}, enteredBy:user.id, createdAt:new Date().toISOString(),
        enteredAt:new Date().toISOString(), demo:false, version:1 };
      DB.db.formRecords = DB.db.formRecords||[];
      DB.db.formRecords.unshift(rec);
    }
    rec.data = {...(rec.data||{}), ...data};
    rec.patientName = rec.data.name||rec.patientName||(p?p.name:'');
    rec.visitDate = rec.data.visitDate||rec.data.assessmentDate||rec.data.dischargeDate||rec.data.admissionDate||'';
    if(p)rec.cycleId=CARE_RULES.programDate(rec.visitDate)?CARE_RULES.recordCycle({date:rec.visitDate},p,DB.db):'';
    rec.updatedAt = new Date().toISOString(); rec.version=(rec.version||1)+1;
    DB.save();
    return {ok:true, rec, msg:'Draft saved on this device. It has not been submitted.'};
  },

  submit(user, {kind, id, patientId, data}){
    const meta=this.meta(kind);
    if(!meta) return {ok:false,msg:'Unknown form.'};
    if(!RBAC.assert(user,'form.create', pctx(patientId), false))
      return {ok:false,msg:'Your role may not submit this form.'};
    const vblock = this.volunteerBlocker(user, kind, patientId? repo.patient(user, patientId):null);
    if(vblock) return {ok:false,msg:vblock};
    const iblock = this.inpatientEpisodeBlocker(kind, patientId);
    if(iblock) return {ok:false,code:'inpatient_episode_required',msg:iblock};
    const v = this.validate(kind, data);
    if(!v.ok) return {ok:false,msg:v.errors[0], errors:v.errors};
    const p = patientId? repo.patient(user, patientId):null;
    if(!p) return {ok:false,msg:'Choose a patient in your scope before submitting.'};
    const date = data.visitDate||data.assessmentDate||data.dischargeDate||data.admissionDate||todayISO();
    const dup = this.duplicate(kind, patientId, date, id);
    if(dup) return {ok:false,msg:`A ${meta.short.toLowerCase()} form already exists for this patient on ${fmtDate(date)} (${dup.id}). Open that record rather than entering it twice.`};
    let rec = id? (DB.db.formRecords||[]).find(r=>r.id===id):null;
    if(id && (!rec || rec.patientId!==patientId || rec.kind!==kind))
      return {ok:false,msg:'Open the original form for the same patient and form type. Submission cannot relink an existing source record.'};
    if(rec && !['draft','returned'].includes(rec.status)) return {ok:false,msg:'Only a draft or returned form can be submitted.'};
    if(!rec){
      rec={ id:uid('frm'), kind, code:meta.code, title:meta.title, patientId, patientName:data.name||p.name,
        countyId:p.countyId, areaId:p.areaId, cycleId:CARE_RULES.recordCycle({date},p,DB.db), enteredBy:user.id, createdAt:new Date().toISOString(),
        demo:false, version:1 };
      DB.db.formRecords=DB.db.formRecords||[]; DB.db.formRecords.unshift(rec);
    }
    // Draft dates can be corrected before submission. Bind the recorded
    // source date (including legacy drafts), never the save / verification
    // date or a prior draft's stale cycle. Submitted sources are immutable.
    rec.cycleId=CARE_RULES.recordCycle({date},p,DB.db);
    Object.assign(rec,{ data:{...data}, patientName:data.name||p.name, visitDate:date,
      status:'submitted', submittedBy:user.id, submittedAt:new Date().toISOString() });
    rec.version=(rec.version||1)+1;
    AUDIT.append({actor:user.id,action:'form.submitted',entity:'form',entityId:rec.id,
      detail:`${meta.title} · ${p.code}`});
    notify(p.caregiverId,'Form submitted for verification',`${meta.short} · ${p.code}`,'info');
    DB.save();
    return {ok:true, rec, msg:`${meta.short} submitted for verification.`};
  },

  verify(user, id, note=''){
    const rec=(DB.db.formRecords||[]).find(r=>r.id===id);
    if(!rec) return {ok:false,msg:'Form not found.'};
    if(!RBAC.assert(user,'form.verify', pctx(rec.patientId), false))
      return {ok:false,msg:'Your role may not verify this form.'};
    if(rec.status!=='submitted') return {ok:false,msg:'Only a submitted form can be verified.'};
    /* Verifying an inpatient sheet is the second attestation of an inpatient
       record, so it needs the same episode the submission needed - including
       for a submitted sheet entered before this gate existed. */
    const iblock=this.inpatientEpisodeBlocker(rec.kind, rec.patientId);
    if(iblock) return {ok:false,code:'inpatient_episode_required',msg:iblock};
    if(rec.enteredBy===user.id && !RBAC.has(user,'system.config'))
      return {ok:false,msg:'The person who entered a form cannot also verify it. A second officer must check it against the paper copy.'};
    rec.status='verified'; rec.verifiedBy=user.id; rec.verifiedAt=new Date().toISOString(); rec.verifyNote=(note||'').slice(0,500);
    rec.publishedAt=rec.verifiedAt; rec.publishedBy=user.id;
    /* Trial Report Verification -> Publish propagation to patient & ministry area */
    const p = DB.db.patients.find(x=>x.id===rec.patientId);
    // A late-verified paper form remains a source in its original cycle.
    // It must never replace a returning patient's new-cycle clinical values.
    if(p && rec.data && CARE_RULES.recordCycle(rec,p,DB.db)===CARE_RULES.cycleId(p)){
      const d = rec.data;
      // The form remains the source of its measurements. Verification alone
      // does not establish a baseline, current status or a same-date BMI, and
      // a late form must not overwrite newer patient measurements.
      if(rec.kind==='discharge'){
        p.dischargeProtocol = Object.assign({}, p.dischargeProtocol||{}, {
          shaActive: d.nhif || '',
          shaLastPaymentDate: d.lastPaymentDate || '',
          believer: d.believer || '',
          convertedDuringLomamo: d.convertedDuring || '',
          completedCycle: d.completedCycle || '',
          repeatPatient: d.repeatPatient || '',
          daysInProgram: d.daysInProgram!==''&&d.daysInProgram!=null&&Number.isFinite(Number(d.daysInProgram))?Number(d.daysInProgram):null,
          orphansPrevented: d.orphansPrevented!==''&&d.orphansPrevented!=null&&Number.isFinite(Number(d.orphansPrevented))?Number(d.orphansPrevented):null,
          otherProgramsDetail: d.otherProgramsDetail || '',
          enteredByName: d.dataEnteredBy || userName(rec.enteredBy),
          updatedBy: user.id,
          updatedAt: rec.verifiedAt
        });
        if(d.advisoryFlag && !/^Clear/i.test(d.advisoryFlag)){
          p.dischargeAdvisory = {
            flagged: true,
            severity: /High/i.test(d.advisoryFlag) ? 'high' : 'watch',
            category: d.advisoryFlag,
            note: d.advisoryReason || 'Review prior discharge record before re-intake.',
            recordedBy: user.id,
            recordedByName: user.name,
            recordedAt: rec.verifiedAt,
            areaId: p.areaId,
            countyId: p.countyId
          };
        }
      }
    }
    AUDIT.append({actor:user.id,action:'form.verified',entity:'form',entityId:rec.id,
      detail:`${rec.title} · ${rec.patientName||rec.patientId} · published to ministry area`});
    DB.save();
    return {ok:true, rec, msg:'Form verified against the paper copy and published to the ministry area register.'};
  },

  returnForCorrection(user, id, reason){
    const rec=(DB.db.formRecords||[]).find(r=>r.id===id);
    if(!rec) return {ok:false,msg:'Form not found.'};
    if(!RBAC.assert(user,'form.verify', pctx(rec.patientId), false))
      return {ok:false,msg:'Your role may not return this form.'};
    if(!reason || !reason.trim()) return {ok:false,msg:'A reason is required.'};
    if(rec.status!=='submitted') return {ok:false,msg:'Only a submitted form can be returned.'};
    rec.status='returned'; rec.returnedBy=user.id; rec.returnedAt=new Date().toISOString(); rec.returnReason=reason.trim();
    rec.history=[...(rec.history||[]),{at:todayISO(),by:user.id,action:'returned',reason:reason.trim()}];
    AUDIT.append({actor:user.id,action:'form.returned',entity:'form',entityId:rec.id,detail:reason.trim()});
    notify(rec.enteredBy,'Form returned for correction',reason.trim(),'warn');
    DB.save();
    return {ok:true, rec, msg:'Returned to the person who entered it.'};
  },

  csv(user){
    const rows=this.records(user);
    return toCSV(rows,[
      {label:'Form',get:r=>r.title},
      {label:'Patient',get:r=>r.patientName||''},
      {label:'Visit date',get:r=>r.visitDate||''},
      {label:'Status',get:r=>r.status},
      {label:'Entered by',get:r=>userName(r.enteredBy)},
      {label:'Entered at',get:r=>(r.enteredAt||'').slice(0,10)},
      {label:'Verified by',get:r=>r.verifiedBy?userName(r.verifiedBy):''},
      {label:'Record',get:r=>r.id}
    ]);
  }
};
function pctx(patientId){
  const p = patientId? DB.db.patients.find(x=>x.id===patientId):null;
  return p? {countyId:p.countyId,areaId:p.areaId}: {};
}

/* ---------------- form editor ---------------- */
function formControl(f, data){
  const v = data[f.k]!==undefined? data[f.k] : '';
  const req = f.req?' required':'';
  const id = 'ff_'+f.k;
  if(f.t==='textarea') return `<textarea class="input" id="${id}" name="${f.k}" rows="3"${req}>${esc(v)}</textarea>`;
  if(f.t==='select'){
    const opts = (f.o||[]).map(o=>`<option value="${esc(o)}" ${String(v)===String(o)?'selected':''}>${esc(o)}</option>`).join('');
    return `<select class="input" id="${id}" name="${f.k}"${req}><option value="">Select</option>${opts}</select>`;
  }
  if(f.t==='checks'){
    return `<div class="checkgrid">${(f.o||[]).map(o=>{
      const on = Array.isArray(v)? v.includes(o) : String(v||'').split(',').map(x=>x.trim()).filter(Boolean).includes(o);
      return `<label class="check"><input type="checkbox" name="${f.k}" value="${esc(o)}" ${on?'checked':''}> ${esc(o)}</label>`;
    }).join('')}</div>`;
  }
  if(f.t==='area'){
    const areas = COUNTIES.flatMap(c=>c.areas.map(a=>({...a,countyId:c.id})));
    return `<select class="input" id="${id}" name="${f.k}"${req}><option value="">Select a ministry area</option>
      ${areas.map(a=>`<option value="${esc(a.name)}" ${String(v)===a.name?'selected':''}>${esc(a.name)} (${esc(countyName(a.countyId))})</option>`).join('')}</select>`;
  }
  if(f.t==='computed') return `<input class="input" id="${id}" name="${f.k}" value="${esc(v)}" readonly tabindex="-1">`;
  if(f.t==='date') return `<input class="input" type="date" id="${id}" name="${f.k}" value="${esc(v)}"${req}>`;
  const extra = f.t==='number'? ` type="number" ${f.min!==undefined?`min="${f.min}"`:''} ${f.max!==undefined?`max="${f.max}"`:''} ${f.step?`step="${f.step}"`:'step="any"'}` : ' type="text"';
  return `<input class="input"${extra} id="${id}" name="${f.k}" value="${esc(v)}"${req} ${f.hint?`placeholder="${esc(f.hint)}"`:''}>`;
}
function formEditor(kind, patientId, recordId){
  const meta = FORMSX.meta(kind), spec = FORM_SPECS[kind];
  if(!meta||!spec) return '';
  const rec = recordId? (DB.db.formRecords||[]).find(r=>r.id===recordId):null;
  const p = patientId? DB.db.patients.find(x=>x.id===patientId): (rec? DB.db.patients.find(x=>x.id===rec.patientId):null);
  const me=AUTH.user? AUTH.user.name.replace(/^Demo - /,''):'';
  const priorVisits = p ? (DB.db.visits||[]).filter(v=>v.patientId===p.id&&CARE_RULES.recordCycle(v,p,DB.db)===CARE_RULES.cycleId(p)).length : 0;
  const nextVisitNo = priorVisits + 1;
  const data = rec? {...rec.data} : {assessmentDate:todayISO(), visitDate:todayISO(), dischargeDate:todayISO(), admissionDate:todayISO(),
    name:p?.name||'', areaLocation: p? areaName(p.areaId):'',
    visitCycleCount: kind==='home_visit' ? nextVisitNo : '',
    caregiverName:me, dataEnteredBy:me, enteredBy:me, providerName:me};
  const evalShowWhen = expr => formFieldVisible(expr,data);
  if(kind==='home_visit')data.changeFromLastVisit=homeHouseholdChange(patientId,data.visitDate,data.personsSharing);
  const recordedBmi = data.bmi ?? '';
  let page = 0;
  const body = spec.map(sec=>{
    const pageHead = sec.page!==page? `<div class="form-page-mark">Page ${sec.page} of ${meta.pages}${meta.partial&&sec.page===1?' (page 2 not supplied)':''}</div>`:'';
    page = sec.page;
    return `${pageHead}<div class="form-section"><h4>${esc(sec.section)}</h4>
      <div class="formgrid">${sec.fields.map(f=>{
        const shown = evalShowWhen(f.showWhen);
        const bmiExtra = f.k==='bmi' ? `<div id="ff_bmi_badge" style="margin-top:4px">${(typeof BMI_CLINICAL!=='undefined' && recordedBmi)? BMI_CLINICAL.badgeHTML(Number(recordedBmi)) : '<span class="xs muted">No automatic calculation or classification. Check source and measurement dates.</span>'}</div>` : '';
        return `<div data-form-required="${f.req?1:0}" class="field ${f.full?'full':f.half?'half':''}" ${f.showWhen?`data-show-when="${esc(f.showWhen)}"`:''} style="${shown?'':'display:none'}">
          <label for="ff_${f.k}">${esc(f.l)}${f.req?' <span style="color:var(--crit)">*</span>':''}</label>
          ${formControl({...f,req:f.req&&shown},data)}${bmiExtra}${f.hint?`<div class="hint">${esc(f.hint)}</div>`:''}</div>`;
      }).join('')}</div></div>`;
  }).join('');
  const trialBanner = kind==='home_visit' ? `<div class="alert warn no-print" style="margin-bottom:10px">${ic('activity',16)}<div>
    <b>CareLink Trial Report Alignment · Home Visit #${nextVisitNo}</b>
    <span class="small">This number counts available linked visit records; it does not establish a clinical schedule. Record only measurements and information from the source and follow the current clinically approved plan.</span>
  </div></div>` : '';
  return `<form data-form="form-save" id="formDoc">
    <input type="hidden" name="kind" value="${esc(kind)}">
    <input type="hidden" name="recordId" value="${esc(recordId||'')}">
    <input type="hidden" name="patientId" value="${esc(patientId||'')}">
    ${trialBanner}
    ${meta.notes.map(n=>`<div class="note no-print" style="margin-bottom:8px">${ic('info',14)}<span>${esc(n)}</span></div>`).join('')}
    ${rec&&rec.status==='returned'?`<div class="alert warn">${ic('alert',16)}<div><b>Returned for correction</b><span class="small">${esc(rec.returnReason||'')}</span></div></div>`:''}
    ${body}
  </form>`;
}
/* Recompute dependent visibility separately so a device-draft restoration can
   reveal the right controls without firing submissions or overwriting values. */
function refreshFormVisibility(form){
  form.querySelectorAll('[data-show-when]').forEach(wrap=>{
    const expr = wrap.getAttribute('data-show-when')||'';
    const values={},fd=new FormData(form);for(const field of formFields(form.elements.kind.value))values[field.k]=field.t==='checks'?fd.getAll(field.k):String(fd.get(field.k)||'');
    const shown=formFieldVisible(expr,values);
    wrap.style.display=shown?'':'none';
    wrap.querySelectorAll('input,select,textarea').forEach(ctrl=>{ctrl.required=shown&&wrap.getAttribute('data-form-required')==='1';});
  });
}
if(typeof document!=='undefined' && !window.__formLiveWired){
  window.__formLiveWired = true;
  const syncFormDoc = e => {
    const form = e.target && e.target.closest && e.target.closest('#formDoc');
    if(!form) return;
    refreshFormVisibility(form);
    const change=form.elements['changeFromLastVisit'];if(change)change.value=homeHouseholdChange(form.elements.patientId.value,form.elements.visitDate.value,form.elements.personsSharing.value);
    const bEl = form.elements['bmi'], badgeHost = form.querySelector('#ff_bmi_badge');
    if(bEl && badgeHost && typeof BMI_CLINICAL!=='undefined')
      badgeHost.innerHTML = BMI_CLINICAL.badgeHTML(bEl.value);
  };
  document.addEventListener('input', syncFormDoc);
  document.addEventListener('change', syncFormDoc);
}

/* ---------------- printable document ---------------- */
function formDoc(rec){
  const meta = FORMSX.meta(rec.kind), spec=FORM_SPECS[rec.kind]||[];
  const template = rec.status==='template';
  const data = template ? {} : (rec.data||{});
  const p = template || rec.patientId==null ? null : (DB.db.patients||[]).find(x=>x.id===rec.patientId);
  let page=null;
  const rows = spec.map((sec, index)=>{
    // The first section follows the header; breaking before it prints a
    // header-only sheet. Only later transitions need a page break.
    const brk = page!==null && sec.page!==page;
    const lastOnPage = !spec[index+1] || spec[index+1].page!==sec.page;
    page=sec.page;
    return `${brk?'<div class="doc-page-break"></div>':''}
      <div class="doc-section"><h4>${esc(sec.section)}</h4>
      ${sec.fields.map(f=>`<div class="doc-row"><span class="dl">${esc(f.l)}</span><span class="dv">${
        f.t==='checks' ? esc(Array.isArray(data[f.k])? data[f.k].join(', ') : data[f.k]||'') : esc(data[f.k]??'')}</span></div>`).join('')}
      ${lastOnPage?`<div class="doc-foot">Page ${sec.page} of ${meta.pages}${rec.kind==='minor_assessment'&&sec.page===4?' (printed on the paper form as Page 4 of 3)':''}</div>`:''}</div>`;
  }).join('');
  return `<div class="form-doc">
    <div class="doc-head">
      <img src="${window.LOGO||''}" alt="">
      <div><div class="doc-org">LOMAMO - LOVE MATTERS MOST MINISTRY KISUMU</div>
        <h2>${esc(meta.title)}</h2>
        ${meta.subtitle?`<div class="doc-sub">${esc(meta.subtitle)}</div>`:''}</div>
      <div class="doc-code">${esc(meta.formNo||'')}</div>
    </div>
    <div class="doc-meta">
      <span><b>Patient</b> ${template?'':esc(rec.patientName||p?.name||'')}</span>
      <span><b>Code</b> ${esc(p?.code||'')}</span>
      <span><b>${template?'Document':'Record'}</b> ${template?'Blank template':esc(rec.id)}</span>
      <span><b>Status</b> ${template?'Not a patient record':esc(titleCase(rec.status))}</span>
    </div>
    ${rows}
    ${meta.partial?`<div class="doc-note"><b>Reproduction note.</b> Only page 1 of the two-page discharge form was supplied. Page 2 has not been invented. This ${template?'template':'record'} is a partial electronic reproduction.</div>`:''}
    <div class="doc-note"><b>Provenance.</b> ${esc(meta.source)}.${template?' Blank template; no patient entry or verification is asserted.':` Entered by ${esc(userName(rec.enteredBy))} on ${esc((rec.enteredAt||rec.createdAt||'').slice(0,10))}${rec.verifiedBy?`; verified by ${esc(userName(rec.verifiedBy))} on ${esc((rec.verifiedAt||'').slice(0,10))}`:''}.`}</div>
  </div>`;
}

function printDoc(title, html){
  html=reportProvenanceHTML()+html;
  /* The document is written once, into a body-level container that only
     printing reveals. The modal shows the same markup for reading. */
  let host=document.getElementById('printRoot');
  if(!host){ host=document.createElement('div'); host.id='printRoot'; host.className='print-root'; document.body.appendChild(host); }
  host.innerHTML=html;
  openModal({title, sub:'Printable document. Print or save as PDF; the console and its controls are excluded from the page.', wide:true, documentPreview:true,
    body:`<div class="print-area" id="printArea">${html}</div>`,
    footer:`<button class="btn btn-ghost" data-act="close-modal">Close</button>
      <button class="btn btn-primary" data-act="do-print">${ic('download',15)} Print or save as PDF</button>`});
}

/* ---------------- views ---------------- */
function renderForms(user, params={}){
  const can = RBAC.has(user,'form.view')||RBAC.has(user,'patient.view.clinical');
  if(!can) return `<div class="card"><div class="card-b">${emptyState('Forms are restricted','Your role does not hold access to clinical forms.','lock')}</div></div>`;
  const rows = FORMSX.records(user, params);
  const byKind = {}, byStatus={};
  (DB.db.formRecords||[]).filter(r=>FORMSX.canSee(user,r)).forEach(r=>{
    byKind[r.kind]=(byKind[r.kind]||0)+1; byStatus[r.status]=(byStatus[r.status]||0)+1;
  });
  const activeKind = params.kind && FORM_KINDS[params.kind] ? params.kind : '';
  const activeMeta = activeKind ? FORM_KINDS[activeKind] : null;
  const volunteer = FORMSX.volunteerRegistration(user);
  const kinds = Object.values(FORM_KINDS).filter(k=>!volunteer.restricted || volunteer.kinds.includes(k.id));
  const volunteerNotice = volunteer.restricted
    ? `<div class="card" style="margin-bottom:16px"><div class="card-b spread" style="gap:12px;flex-wrap:wrap">
        <div><b>${volunteer.registered?'Volunteer registration on file':'No volunteer registration on file'}</b>
        <div class="xs muted" style="margin-top:2px">${esc(volunteer.registered
          ? `Home visits only, in ${volunteer.areas.join(', ')}. Hospital, assessment and discharge forms remain staff tasks.`
          : volunteer.msg)}</div></div>
        <span class="badge ${volunteer.registered?'b-ok':'b-warn'}">${volunteer.registered?'Home visits only':'Entering forms blocked'}</span>
      </div></div>`
    : '';
  return pageHead('Paper forms','The six LOMAMO physical forms, digitised field for field with Trial Report skip logic, dual caregiver signatures, 3-visit weight/BMI tracking, offline proofreading, and County Admin verification -> publish workflow.',
    `${RBAC.has(user,'hardcopy.intake')?`<button class="btn btn-sm btn-ghost" data-act="go" data-v="hardcopy">${ic('upload',15)} Hard-Copy Intake & Scans</button>`:''}
     <button class="btn btn-sm btn-ghost" data-act="download-forms-csv">${ic('download',15)} Export list</button>`)
  + volunteerNotice
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Records in scope', num(rows.length), activeMeta ? `Filtered: ${activeMeta.short}` : 'All 6 LOMAMO forms','','clipboard')}
      ${kpi('Awaiting verification', num(byStatus.submitted||0),'Submitted, awaiting Admin check','warn','check')}
      ${kpi('Verified & published', num(byStatus.verified||0),'Checked against signed paper','ok','shieldcheck')}
      ${kpi('Returned', num(byStatus.returned||0),'For correction','crit','alert')}
    </div>`
  + `<div class="grid g3" style="margin-bottom:16px">
      ${kinds.map(k=>{
        const isSel = activeKind === k.id;
        return `<div class="card form-kind-card ${isSel?'form-kind-active':''}">
          <div class="card-h"><h3 style="font-size:13.5px">${esc(k.short)}</h3>
            <div class="r">${badge(num(byKind[k.id]||0)+' record'+((byKind[k.id]||0)===1?'':'s'), isSel?'b-info':'b-neutral', 'nodot')}</div>
          </div>
          <div class="card-b">
            <div class="xs muted">${esc(k.formNo||'Official physical form')} · ${k.partial? 'page 1 of '+k.pages+' supplied' : k.pages+' printed page'+(k.pages===1?'':'s')}</div>
            ${k.id==='hospital_inpatient'?'<div class="xs" style="margin-top:8px;color:var(--warn,#B45309)">An inpatient sheet can be drafted, but it cannot be submitted or verified until this patient has an open hospital admission episode recorded.</div>':''}
            <div class="row" style="margin-top:10px;gap:6px;flex-wrap:wrap">
              <button class="btn btn-xs btn-primary" data-act="new-form" data-kind="${k.id}">${ic('plus',13)} New</button>
              <button class="btn btn-xs ${isSel?'btn-primary':'btn-ghost'}" data-act="open-forms" data-kind="${k.id}">${ic('book',13)} Open (${num(byKind[k.id]||0)})</button>
              <button class="btn btn-xs btn-ghost" data-act="preview-blank-form" data-kind="${k.id}" title="View & print blank physical form template">${ic('eye',13)} Blank sheet</button>
            </div>
          </div>
        </div>`;
      }).join('')}
    </div>`
  + (activeMeta ? `<div class="card form-open-drawer" style="margin-bottom:16px;border-color:var(--accent)">
      <div class="card-b spread" style="flex-wrap:wrap;gap:12px">
        <div>
          <div class="xs muted" style="text-transform:uppercase;letter-spacing:.08em">Opened Form Register · ${esc(activeMeta.formNo||activeMeta.code)}</div>
          <h3 style="font-size:16px;margin-top:2px">${esc(activeMeta.title)} — ${num(rows.length)} record${rows.length===1?'':'s'} in your scope</h3>
          <div class="xs muted" style="margin-top:2px">${esc(activeMeta.source)}</div>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-xs btn-ghost" data-act="preview-blank-form" data-kind="${activeMeta.id}">${ic('file',13)} View / Print Blank Form</button>
          <button class="btn btn-xs btn-primary" data-act="new-form" data-kind="${activeMeta.id}">${ic('plus',13)} New ${esc(activeMeta.short)}</button>
          <button class="btn btn-xs btn-ghost" data-act="open-forms" data-kind="">${ic('x',13)} Show all 6 forms</button>
        </div>
      </div>
    </div>` : '')
  + card(activeMeta ? `${activeMeta.short} records (${rows.length})` : 'Recent form records', table([
      {label:'Form',render:r=>`<b>${esc(FORM_KINDS[r.kind]?.short||r.kind)}</b><div class="xs muted">${esc(r.code||'')}</div>`},
      {label:'Patient',render:r=>`${esc(r.patientName||'')}<div class="xs muted">${esc(r.patientId||'')}</div>`},
      {label:'Visit date',render:r=>esc(r.visitDate?fmtDate(r.visitDate):'-')},
      {label:'Status',render:r=>badge(r.publishedAt?'Verified & Published':titleCase(r.status), r.status==='verified'?'b-ok':r.status==='submitted'?'b-warn':r.status==='returned'?'b-crit':'b-neutral')},
      {label:'Entered by',render:r=>esc(userName(r.enteredBy))},
      {label:'',cls:'act',render:r=>`<button class="btn btn-xs btn-ghost" data-act="open-form" data-id="${r.id}">Open</button>`}
    ], rows.slice(0,60), {emptyMsg: activeMeta ? `No ${activeMeta.short.toLowerCase()} records entered in your scope yet — click "+ New ${activeMeta.short}" or "View / Print Blank Form" above.` : 'No forms recorded yet. Choose a form above to begin.'}),
    {foot:`<span>${ic('lock',13)} Clinical forms are visible only to roles with form access, scoped by county and ministry area.</span>`});
}

function renderFormRecord(user, params={}){
  const rec=(DB.db.formRecords||[]).find(r=>r.id===params.id);
  if(!rec) return `<div class="card"><div class="card-b">${emptyState('Form not found','The record does not exist.','file')}</div></div>`;
  if(!FORMSX.canSee(user,rec)) return deniedPanel('form.view');
  const p=DB.db.patients.find(x=>x.id===rec.patientId);
  return pageHead(FORM_KINDS[rec.kind]?.title||rec.title, `${rec.patientName||''} · ${rec.status==='verified'?'Verified':'Not yet verified'}`, `
    <button class="btn btn-sm btn-ghost" data-act="go" data-v="forms">${ic('back',15)} Back to Forms</button>
    <button class="btn btn-sm btn-ghost" data-act="print-form" data-id="${rec.id}">${ic('download',15)} Print</button>
    ${rec.status==='draft'?`<button class="btn btn-sm btn-primary" data-act="edit-form" data-id="${rec.id}">Continue draft</button>`:''}
    ${rec.status==='submitted'&&RBAC.has(user,'form.verify')?`<button class="btn btn-sm btn-primary" data-act="verify-form" data-id="${rec.id}">Verify</button>
      <button class="btn btn-sm btn-ghost" data-act="return-form" data-id="${rec.id}">Return</button>`:''}`)
  + `<div class="grid g2">
      ${card('Record', `<dl class="dl">
        <dt>Patient</dt><dd>${esc(rec.patientName||'')} ${p?`<span class="xs muted">${esc(p.code)}</span>`:''}</dd>
        <dt>Form</dt><dd>${esc(FORM_KINDS[rec.kind]?.title||rec.title)}</dd>
        <dt>Printed number</dt><dd>${esc(rec.code||'-')}</dd>
        <dt>Visit date</dt><dd>${rec.visitDate?esc(fmtDate(rec.visitDate)):'-'}</dd>
        <dt>Status</dt><dd>${badge(titleCase(rec.status), rec.status==='verified'?'b-ok':rec.status==='submitted'?'b-warn':rec.status==='returned'?'b-crit':'b-neutral')}</dd>
        <dt>Entered by</dt><dd>${esc(userName(rec.enteredBy))} · ${esc((rec.enteredAt||rec.createdAt||'').slice(0,10))}</dd>
        ${rec.verifiedBy?`<dt>Verified by</dt><dd>${esc(userName(rec.verifiedBy))} · ${esc((rec.verifiedAt||'').slice(0,10))}</dd>`:''}
        ${rec.status==='returned'?`<dt>Reason returned</dt><dd>${esc(rec.returnReason||'')}</dd>`:''}
      </dl>
      ${(FORM_KINDS[rec.kind]?.notes||[]).map(n=>`<div class="note" style="margin-top:10px">${ic('info',14)}<span>${esc(n)}</span></div>`).join('')}`)}
      ${card('Preview', `<div class="doc-scroll">${formDoc(rec)}</div>`)}
    </div>`;
}

/* New-form modal: choose a patient, then edit. */
function openFormEditor(kind, patientId, recordId){
  const meta=FORM_KINDS[kind];
  if(!meta) return toast('Unknown form','','err');
  openModal({title:(recordId?'Edit ':'New ')+meta.short, sub:`${meta.code||''} · ${meta.source}`,
    wide:true, body:formEditor(kind, patientId, recordId),
    footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
      <button class="btn btn-ghost" data-act="proofread-form" data-kind="${kind}">${ic('eye',14)} Check form & wording privacy</button>
      <button class="btn btn-ghost" data-act="save-form-draft" data-kind="${kind}">Save draft</button>
      <button class="btn btn-primary" data-act="submit-form" data-kind="${kind}">Submit for verification</button>`});
}

/* Read a FormData into the shape the validators expect. */
function formDataFrom(d){
  const kind=d.get('kind'); const out={};
  formFields(kind).forEach(f=>{
    if(f.t==='checks'){
      const all = d.getAll? d.getAll(f.k) : [String(d.get(f.k)||'')];
      out[f.k]=all.filter(Boolean);
    } else {
      out[f.k]=String(d.get(f.k)??'').trim();
    }
  });
  const captured={...out};for(const field of formFields(kind))if(!formFieldVisible(field.showWhen,captured))delete out[field.k];
  return out;
}
