import PhoneInput from "react-phone-input-2";
import "react-phone-input-2/lib/style.css";

export default function PhoneNumberInput({ value, onChange, required = false, disabled = false }) {
  return (
    <div className="cueops-phone-field">
      <PhoneInput
        country="in"
        value={value || ""}
        onChange={(phone, country) => {
          onChange({
            phone: phone ? `+${phone.replace(/\D/g, "")}` : "",
            countryCode: `+${country.dialCode}`,
            countryISO: country.countryCode
          });
        }}
        enableSearch
        countryCodeEditable={false}
        disableDropdown={false}
        disabled={disabled}
        inputProps={{
          required,
          name: "phone",
          autoComplete: "tel",
          "aria-label": "Customer phone number"
        }}
        containerClass="cueops-phone-container"
        inputClass="cueops-phone-input"
        buttonClass="cueops-phone-button"
        dropdownClass="cueops-phone-dropdown"
        searchClass="cueops-phone-search"
        inputStyle={{
          width: "100%",
          height: "34px",
          paddingLeft: "48px",
          background: "var(--surface-input, #101010)",
          color: "var(--text-primary, #ffffff)",
          border: "1px solid var(--border-strong, #292929)",
          borderRadius: "8px",
          fontSize: "13px"
        }}
        buttonStyle={{
          background: "var(--surface-input, #101010)",
          border: "1px solid var(--border-strong, #292929)",
          borderRight: "0",
          borderRadius: "8px 0 0 8px"
        }}
        dropdownStyle={{
          background: "var(--surface-raised, #171717)",
          color: "var(--text-primary, #ffffff)",
          border: "1px solid var(--border-strong, #353535)"
        }}
        searchStyle={{
          width: "calc(100% - 12px)",
          margin: "6px",
          padding: "7px 9px",
          background: "var(--surface-input, #101010)",
          color: "var(--text-primary, #ffffff)",
          border: "1px solid var(--border-strong, #353535)",
          borderRadius: "6px"
        }}
      />
      <style>{`
        .cueops-phone-field,.cueops-phone-container{width:100%;min-width:0;position:relative}
        .cueops-phone-container .form-control.cueops-phone-input{width:100%!important;max-width:100%!important;height:34px!important;box-sizing:border-box;background:var(--surface-input,#101010)!important;color:var(--text-primary,#fff)!important;border:1px solid var(--border-strong,#353535)!important;border-radius:8px!important;padding-left:48px!important;font-size:13px!important;}
        .cueops-phone-container .flag-dropdown.cueops-phone-button{top:0;left:0;height:34px;background:var(--surface-input,#101010)!important;border:1px solid var(--border-strong,#353535)!important;border-right:0!important;border-radius:8px 0 0 8px!important;}
        .cueops-phone-container .flag-dropdown.open{z-index:1002;background:var(--surface-raised,#171717)!important}
        .cueops-phone-container .selected-flag{height:32px;background:transparent!important;border-radius:8px 0 0 8px!important}
        .cueops-phone-container .selected-flag:hover,.cueops-phone-container .selected-flag:focus{background:var(--surface-hover,#252525)!important}
        .cueops-phone-container .country-list.cueops-phone-dropdown{position:absolute!important;top:36px!important;left:0!important;width:300px!important;max-width:min(300px,calc(100vw - 32px))!important;max-height:250px!important;overflow-y:auto!important;overflow-x:hidden!important;z-index:1001!important;box-sizing:border-box!important;margin:0!important;padding:4px 0!important;background:var(--surface-raised,#171717)!important;color:var(--text-primary,#fff)!important;border:1px solid var(--border-strong,#353535)!important;border-radius:9px!important;box-shadow:0 12px 32px rgba(0,0,0,.45)!important}
        .cueops-phone-container .country-list .country{display:flex;align-items:center;min-height:34px;padding:7px 10px!important;color:var(--text-primary,#fff)!important;}
        .cueops-phone-container .country-list .country:hover,.cueops-phone-container .country-list .country.highlight{background:var(--surface-hover,#292929)!important}
        .cueops-phone-container .country-list .country-name,.cueops-phone-container .country-list .dial-code{color:var(--text-primary,#fff)!important}
        .cueops-phone-container .country-list .dial-code{opacity:.7}
        .cueops-phone-container .country-list .search{position:sticky;top:0;z-index:2;padding:5px!important;background:var(--surface-raised,#171717)!important}
        .cueops-phone-container .country-list .search-box{width:100%!important;box-sizing:border-box!important;background:var(--surface-input,#101010)!important;color:var(--text-primary,#fff)!important;border:1px solid var(--border-strong,#353535)!important;border-radius:6px!important;padding:7px 9px!important;}
        .cueops-phone-container .country-list .search-box::placeholder{color:var(--text-muted,#999)!important}
        .cueops-phone-container .country-list .divider{border-bottom-color:var(--border-subtle,var(--border-strong,#353535))!important}
      `}</style>
    </div>
  );
}
